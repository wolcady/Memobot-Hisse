import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ALLOWED_PUBLIC_CONTENT, DENIED_PUBLIC_CONTENT,
  inventoryCollected, egressPerformed, secretsRead,
  assertInventoryIsReadOnly, assertInstalledMatchesLock, assertUrlRequirementPinned,
  evaluateEgress, assertEgressAllowed, assertAdvisoryResolved, assertDependencyIdentityApproved,
  buildSecurityInventorySnapshot,
  type RuntimeInventory, type DependencyIdentity, type UrlRequirement,
  type EgressRequest, type EgressSurface, type AdvisoryRecord, type PublicContentClass,
  type SecurityInventorySnapshotInput,
} from '../../shared/security-inventory-contract.ts'

// --- fixtures ---------------------------------------------------------------------------------

const PINNED_URL =
  'https://github.com/TauricResearch/TradingAgents/archive/c4544913a14ed3df5f1ed7b9e8483270ce20682a.zip'

function inventory(overrides: Partial<RuntimeInventory> = {}): RuntimeInventory {
  return {
    source: 'TARGET_HOST',
    os: 'Windows 11 Pro 26300',
    nodeVersion: 'v22.24.0',
    npmVersion: '10.9.9',
    pythonEnvironments: [
      { name: 'BORSAPY_PYTHON', pythonVersion: '3.12.10', packageCount: 50, manifestVerified: true },
      { name: 'MEMOBOT_US_RESEARCH_PYTHON', pythonVersion: '3.12.10', packageCount: 144, manifestVerified: true },
    ],
    installedDuringCollection: false,
    observedAt: '2026-12-24T21:00:00Z',
    ...overrides,
  }
}

function dep(name: string, version: string, ecosystem: 'npm' | 'PyPI' = 'npm'): DependencyIdentity {
  return { ecosystem, name, version }
}

function urlRequirement(overrides: Partial<UrlRequirement> = {}): UrlRequirement {
  return { name: 'tradingagents', url: PINNED_URL, recordedDirectUrl: PINNED_URL, specifier: null, ...overrides }
}

function egress(overrides: Partial<EgressRequest> = {}): EgressRequest {
  return { surface: 'ARTIFACT', contentClass: 'SYNTHETIC_RESULT', tradeDataClass: null, approvalRef: null, ...overrides }
}

function advisory(overrides: Partial<AdvisoryRecord> = {}): AdvisoryRecord {
  return {
    advisoryId: 'GHSA-67qx-9g9r-35qr',
    identity: dep('domutils', '4.1.0'),
    resolution: 'FIXED_BY_OVERRIDE',
    fixedVersion: '4.1.0',
    ownerApprovalRef: null,
    residualRationale: null,
    ...overrides,
  }
}

// --- sabitler ---------------------------------------------------------------------------------

test('safety flags are hardcoded', () => {
  assert.equal(inventoryCollected, false)
  assert.equal(egressPerformed, false)
  assert.equal(secretsRead, false)
})

test('the SEC-006 content dictionaries are reproduced exactly', () => {
  assert.equal(ALLOWED_PUBLIC_CONTENT.length, 6)
  assert.equal(DENIED_PUBLIC_CONTENT.length, 8)
  assert.ok(DENIED_PUBLIC_CONTENT.includes('UNKNOWN'))
  assert.ok(!ALLOWED_PUBLIC_CONTENT.includes('UNKNOWN'))
  for (const cls of ALLOWED_PUBLIC_CONTENT) assert.ok(!DENIED_PUBLIC_CONTENT.includes(cls))
})

test('the content dictionaries are frozen', () => {
  assert.throws(() => (ALLOWED_PUBLIC_CONTENT as PublicContentClass[]).push('UNKNOWN'))
})

// --- salt-okunur envanter -----------------------------------------------------------------------

test('a read-only target-host inventory is accepted', () => {
  assert.doesNotThrow(() => assertInventoryIsReadOnly(inventory()))
})

test('an inventory from a run that installed packages is not read-only evidence', () => {
  // Bu projede gerceklesti: bekcinin ilk calistirilmasi ~130 paket kurdu.
  assert.throws(
    () => assertInventoryIsReadOnly(inventory({ installedDuringCollection: true })),
    /installed packages; it is not read-only evidence/,
  )
})

test('a CI runner inventory is not a target-host inventory', () => {
  assert.throws(() => assertInventoryIsReadOnly(inventory({ source: 'CI_RUNNER' })), /is not the target host/)
  assert.throws(() => assertInventoryIsReadOnly(inventory({ source: 'SYNTHETIC' })), /is not the target host/)
  assert.throws(() => assertInventoryIsReadOnly(inventory({ source: 'LEGACY_LAPTOP' })), /is not the target host/)
})

test('an incomplete inventory is refused', () => {
  assert.throws(() => assertInventoryIsReadOnly(inventory({ nodeVersion: null })), /os, node and npm versions/)
  assert.throws(() => assertInventoryIsReadOnly(inventory({ npmVersion: null })), /os, node and npm versions/)
  assert.throws(() => assertInventoryIsReadOnly(inventory({ os: null })), /os, node and npm versions/)
  assert.throws(() => assertInventoryIsReadOnly(inventory({ observedAt: null })), /no observation time/)
})

test('a python environment that failed its manifest verification blocks the inventory', () => {
  const envs = inventory().pythonEnvironments.map((e, i) => (i === 1 ? { ...e, manifestVerified: false } : e))
  assert.throws(
    () => assertInventoryIsReadOnly(inventory({ pythonEnvironments: envs })),
    /MEMOBOT_US_RESEARCH_PYTHON did not pass its manifest verification/,
  )
})

test('duplicate or unnamed python environments are refused', () => {
  const envs = [...inventory().pythonEnvironments, inventory().pythonEnvironments[0]!]
  assert.throws(() => assertInventoryIsReadOnly(inventory({ pythonEnvironments: envs })), /duplicate python environment/)
  assert.throws(
    () => assertInventoryIsReadOnly(inventory({ pythonEnvironments: [{ name: '', pythonVersion: '3.12.10', packageCount: 1, manifestVerified: true }] })),
    /has no name/,
  )
})

// --- lock mismatch ------------------------------------------------------------------------------

test('installed matching the lockfile exactly is accepted', () => {
  const list = [dep('a', '1.0.0'), dep('b', '2.0.0')]
  assert.doesNotThrow(() => assertInstalledMatchesLock(list, list))
})

test('a package installed but absent from the lockfile is refused', () => {
  assert.throws(
    () => assertInstalledMatchesLock([dep('a', '1.0.0'), dep('rogue', '9.9.9')], [dep('a', '1.0.0')]),
    /npm:rogue is not in the lockfile/,
  )
})

test('version drift between lockfile and installed is refused', () => {
  assert.throws(
    () => assertInstalledMatchesLock([dep('a', '1.0.1')], [dep('a', '1.0.0')]),
    /version drift for npm:a: lockfile 1.0.0, installed 1.0.1/,
  )
})

test('a locked package that is not installed is refused', () => {
  assert.throws(
    () => assertInstalledMatchesLock([dep('a', '1.0.0')], [dep('a', '1.0.0'), dep('missing', '1.0.0')]),
    /npm:missing is not installed/,
  )
})

test('the same name in two ecosystems is not a collision', () => {
  const list = [dep('requests', '1.0.0', 'npm'), dep('requests', '2.0.0', 'PyPI')]
  assert.doesNotThrow(() => assertInstalledMatchesLock(list, list))
})

test('a duplicate installed identity is refused', () => {
  assert.throws(
    () => assertInstalledMatchesLock([dep('a', '1.0.0'), dep('a', '1.0.0')], [dep('a', '1.0.0')]),
    /duplicate installed identity npm:a/,
  )
})

// --- commit-pinned arşiv / PEP 610 ------------------------------------------------------------------

test('a commit-pinned archive whose direct_url matches is accepted', () => {
  assert.doesNotThrow(() => assertUrlRequirementPinned(urlRequirement()))
})

test('a mutable branch or tag URL is refused', () => {
  for (const url of [
    'https://github.com/TauricResearch/TradingAgents/archive/main.zip',
    'https://github.com/TauricResearch/TradingAgents/archive/v0.7.1.zip',
    'https://github.com/TauricResearch/TradingAgents/archive/c4544913.zip',
    'git+https://github.com/TauricResearch/TradingAgents.git',
  ]) {
    assert.throws(() => assertUrlRequirementPinned(urlRequirement({ url, recordedDirectUrl: url })), /immutable GitHub commit archive/)
  }
})

test('a URL requirement may not carry a version specifier', () => {
  assert.throws(() => assertUrlRequirementPinned(urlRequirement({ specifier: '==0.7.1' })), /may not carry a version specifier/)
})

test('a PyPI install does not satisfy a URL pin', () => {
  assert.throws(() => assertUrlRequirementPinned(urlRequirement({ recordedDirectUrl: null })), /records no direct_url.json/)
})

test('a direct_url recording a different archive is refused', () => {
  const other = 'https://github.com/TauricResearch/TradingAgents/archive/' + 'd'.repeat(40) + '.zip'
  assert.throws(() => assertUrlRequirementPinned(urlRequirement({ recordedDirectUrl: other })), /does not match the pinned archive/)
})

// --- egress: default DENY ----------------------------------------------------------------------------

test('an allowed content class on a known surface passes', () => {
  assert.doesNotThrow(() => assertEgressAllowed(egress()))
  for (const contentClass of ALLOWED_PUBLIC_CONTENT) {
    assert.equal(evaluateEgress(egress({ contentClass })).allowed, true, contentClass)
  }
})

test('every denied content class is blocked on every surface', () => {
  const surfaces: readonly EgressSurface[] = ['REPOSITORY', 'RUNNER_INPUT', 'LOG', 'CACHE', 'CHECKPOINT', 'ARTIFACT', 'RELEASE']
  for (const contentClass of DENIED_PUBLIC_CONTENT) {
    for (const surface of surfaces) {
      const decision = evaluateEgress(egress({ contentClass, surface }))
      assert.equal(decision.allowed, false, `${contentClass} on ${surface}`)
      assert.equal(decision.reason, 'BLOCKED_PRIVATE_DATA')
    }
  }
})

test('unclassified content is denied rather than waved through', () => {
  assert.equal(evaluateEgress(egress({ contentClass: 'UNKNOWN' })).allowed, false)
})

test('an unknown surface is denied', () => {
  const decision = evaluateEgress(egress({ surface: 'EMAIL' as EgressSurface }))
  assert.equal(decision.allowed, false)
  assert.equal(decision.reason, 'BLOCKED_SECURITY')
})

test('executed trade data never leaves, whatever content class wraps it', () => {
  for (const tradeDataClass of ['REAL', 'PAPER', 'UNKNOWN'] as const) {
    for (const contentClass of ALLOWED_PUBLIC_CONTENT) {
      const decision = evaluateEgress(egress({ contentClass, tradeDataClass }))
      assert.equal(decision.allowed, false, `${tradeDataClass} under ${contentClass}`)
      assert.equal(decision.reason, 'BLOCKED_PRIVATE_DATA')
    }
  }
})

test('simulated and indicative trade data may pass under an allowed class', () => {
  for (const tradeDataClass of ['SIMULATED', 'INDICATIVE'] as const) {
    assert.equal(evaluateEgress(egress({ tradeDataClass })).allowed, true, tradeDataClass)
  }
})

test('an approval reference is refused while SEC-006 approves no publication', () => {
  const decision = evaluateEgress(egress({ approvalRef: 'ADR-9999' }))
  assert.equal(decision.allowed, false)
  assert.equal(decision.reason, 'BLOCKED_APPROVAL')
})

test('a refused egress throws rather than passing silently', () => {
  assert.throws(() => assertEgressAllowed(egress({ contentClass: 'CREDENTIAL' })), /egress refused on ARTIFACT: BLOCKED_PRIVATE_DATA/)
})

// --- advisory ve artık risk ---------------------------------------------------------------------------

test('an advisory fixed by an override is accepted', () => {
  assert.doesNotThrow(() => assertAdvisoryResolved(advisory()))
})

test('an unresolved advisory is refused', () => {
  assert.throws(
    () => assertAdvisoryResolved(advisory({ resolution: 'UNRESOLVED', fixedVersion: null })),
    /is unresolved for domutils/,
  )
})

test('a fix that names no fixed version is not evidence', () => {
  assert.throws(() => assertAdvisoryResolved(advisory({ fixedVersion: null })), /names no fixed version/)
  assert.throws(
    () => assertAdvisoryResolved(advisory({ resolution: 'FIXED_BY_PIN', fixedVersion: null })),
    /names no fixed version/,
  )
})

test('accepted residual risk demands both an owner approval and a rationale', () => {
  const base = advisory({ resolution: 'RESIDUAL_ACCEPTED', fixedVersion: null })
  assert.throws(() => assertAdvisoryResolved(base), /carries no owner approval/)
  assert.throws(
    () => assertAdvisoryResolved({ ...base, ownerApprovalRef: 'V6-ADR-0068' }),
    /carries no rationale/,
  )
  assert.doesNotThrow(() => assertAdvisoryResolved({
    ...base, ownerApprovalRef: 'V6-ADR-0068', residualRationale: 'runtime never evaluates untrusted expressions',
  }))
})

test('a record may not claim both a fix and residual risk', () => {
  assert.throws(
    () => assertAdvisoryResolved(advisory({ resolution: 'RESIDUAL_ACCEPTED', fixedVersion: '14.0.0', ownerApprovalRef: 'x', residualRationale: 'y' })),
    /claims residual risk while naming a fixed version/,
  )
  assert.throws(
    () => assertAdvisoryResolved(advisory({ ownerApprovalRef: 'x' })),
    /is fixed; it may not also carry residual-risk fields/,
  )
})

test('an advisory with no identifier is refused', () => {
  assert.throws(() => assertAdvisoryResolved(advisory({ advisoryId: '' })), /no identifier/)
})

// --- onaylı kimlik kümesi ------------------------------------------------------------------------------

test('an approved identity at the approved version passes', () => {
  const approved = [dep('domutils', '4.1.0'), dep('Pillow', '13.0.0', 'PyPI')]
  assert.doesNotThrow(() => assertDependencyIdentityApproved(dep('domutils', '4.1.0'), approved))
})

test('an identity outside the approved set is refused', () => {
  assert.throws(
    () => assertDependencyIdentityApproved(dep('left-pad', '1.0.0'), [dep('domutils', '4.1.0')]),
    /npm:left-pad is not in the approved identity set/,
  )
})

test('an approved name at an unapproved version is refused', () => {
  assert.throws(
    () => assertDependencyIdentityApproved(dep('domutils', '3.2.2'), [dep('domutils', '4.1.0')]),
    /approved at 4.1.0 but present at 3.2.2/,
  )
})

// --- snapshot --------------------------------------------------------------------------------------------

function snapshotInput(overrides: Partial<SecurityInventorySnapshotInput> = {}): SecurityInventorySnapshotInput {
  const list = [dep('domutils', '4.1.0')]
  return {
    generatedAt: '2026-12-25T00:00:00Z',
    inventory: inventory(),
    installed: list,
    locked: list,
    advisories: [advisory()],
    ...overrides,
  }
}

test('a clean snapshot reports no blocking reasons and pins every safety field', () => {
  const snapshot = buildSecurityInventorySnapshot(snapshotInput())
  assert.equal(snapshot.inventoryAcceptable, true)
  assert.deepEqual(snapshot.blockingReasons, [])
  assert.equal(snapshot.inventoryCollected, false)
  assert.equal(snapshot.egressPerformed, false)
  assert.equal(snapshot.secretsRead, false)
})

test('inventoryAcceptable is derived and every blocking reason is collected at once', () => {
  const snapshot = buildSecurityInventorySnapshot(snapshotInput({
    inventory: inventory({ installedDuringCollection: true }),
    installed: [dep('domutils', '3.2.2')],
    locked: [dep('domutils', '4.1.0')],
    advisories: [advisory({ resolution: 'UNRESOLVED', fixedVersion: null })],
  }))
  assert.equal(snapshot.inventoryAcceptable, false)
  assert.equal(snapshot.blockingReasons.length, 3)
  assert.ok(snapshot.blockingReasons.some(r => r.startsWith('inventory:')))
  assert.ok(snapshot.blockingReasons.some(r => r.startsWith('lock:')))
  assert.ok(snapshot.blockingReasons.some(r => r.startsWith('advisory GHSA-67qx-9g9r-35qr:')))
})

test('snapshot requires a generation time', () => {
  assert.throws(() => buildSecurityInventorySnapshot(snapshotInput({ generatedAt: '' })), /requires a generation time/)
})
