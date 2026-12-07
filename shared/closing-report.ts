export const closingReportPath = '/api/bist/closing-report'
export type ReportDeliveryState = 'WAITING' | 'PENDING' | 'SENDING' | 'SENT' | 'RETRY' | 'UNCERTAIN'
export interface ClosingReportStatus { day: string; createdAt: string | null; state: ReportDeliveryState; deliveredAt: string | null }
