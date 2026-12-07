import { usMarketPath } from '../../shared/us-market'

export async function usMarketRequest<T>(action?: string, values?: Record<string, unknown>, section?: 'progress' | 'screen' | 'scan' | 'paper' | 'notices' | 'options' | 'forward' | 'forwardModels' | 'modelPortfolio' | 'overview' | 'search'): Promise<T> {
  const response = await fetch(usMarketPath + (section ? '?' + section + '=1' : ''), action ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...values }),
  } : { cache: 'no-store' })
  if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('ABD piyasa servisine erişilemedi.')
  const data = await response.json() as T & { error?: string }
  if (!response.ok) throw new Error(data.error || 'ABD piyasa isteği tamamlanamadı.')
  return data
}
