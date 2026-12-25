import { strict as assert } from 'node:assert'
import test from 'node:test'
import {
  assertNoPlaceholderForUnknownField,
  controlCenterPath,
  fieldStateCarriesValue,
} from '../../shared/control-center-contract.ts'
import type { FieldState } from '../../shared/control-center-contract.ts'

/**
 * "Taşıyan durum" yükleminin testi. Bu kural üç yerde uygulanıyor -- sözleşmenin kendi denetimi,
 * sunucu toplayıcısı ve arayüz -- ve üçü de artık bu tek yüklemi çağırıyor. Testler yüklemi
 * sınıyor, kopyalarını değil: kopya kalmadı.
 */

const allStates: FieldState[] = ['AVAILABLE', 'EMPTY', 'LOADING', 'STALE', 'UNKNOWN', 'ERROR', 'DISABLED', 'DEMO']

test('yol sabiti tek kaynaktan gelir', () => {
  assert.equal(controlCenterPath, '/api/control-center')
})

test('yalnız üç durum değer taşır', () => {
  const carrying = allStates.filter(fieldStateCarriesValue)
  assert.deepEqual(carrying, ['AVAILABLE', 'EMPTY', 'DEMO'])
})

test('taşımayan her durum sayıyı reddeder, sıfır dahil', () => {
  for (const state of allStates) {
    if (fieldStateCarriesValue(state)) continue
    // Uydurma sifir, uydurma sayi kadar yanlistir: ikisi de kanit yokken deger iddia eder.
    assert.throws(() => assertNoPlaceholderForUnknownField('deneme', state, [0]), /placeholder violation/)
    assert.throws(() => assertNoPlaceholderForUnknownField('deneme', state, [42]), /placeholder violation/)
    assert.throws(() => assertNoPlaceholderForUnknownField('deneme', state, [false]), /placeholder violation/)
    assert.throws(() => assertNoPlaceholderForUnknownField('deneme', state, ['TRY']), /placeholder violation/)
  }
})

test('taşımayan durum null kabul eder', () => {
  for (const state of allStates) {
    if (fieldStateCarriesValue(state)) continue
    assert.doesNotThrow(() => assertNoPlaceholderForUnknownField('deneme', state, [null, null]))
  }
})

test('taşıyan durum doğrulanmış sıfırı geçirir', () => {
  for (const state of allStates) {
    if (!fieldStateCarriesValue(state)) continue
    // EMPTY olculmus bir sifirdir; tire ile gizlenirse dogrulanmis sonuc kaybolur.
    assert.doesNotThrow(() => assertNoPlaceholderForUnknownField('deneme', state, [0]))
    assert.doesNotThrow(() => assertNoPlaceholderForUnknownField('deneme', state, [42, 'TRY', false]))
  }
})

test('EMPTY ile UNKNOWN yapısal olarak farklı taraftadır', () => {
  // Dogrulanmis sifir ile kanitin yoklugu ayni muameleyi gorurse, veri akmamasi
  // "sonuc yok" diye okunur -- bu modulun engellemek icin var oldugu sey.
  assert.equal(fieldStateCarriesValue('EMPTY'), true)
  assert.equal(fieldStateCarriesValue('UNKNOWN'), false)
})

test('DISABLED bilinmeyen değildir ama değer de taşımaz', () => {
  // Yapilandirilmamis motor ile okunamamis motor farkli sorunlardir; ikisi de sayi tasimaz.
  assert.equal(fieldStateCarriesValue('DISABLED'), false)
  assert.equal(fieldStateCarriesValue('UNKNOWN'), false)
})
