import type { IncomingMessage } from 'node:http'
import { localBulletinRequest } from '../bulletins/runtime.ts'
import { uiRequest, tailscaleReadRequest } from '../ui-request.ts'
/** No host/header-only inference; reuse the existing trusted transport checks. */
export function optionAccess(request:IncomingMessage){
 if(!uiRequest(request))return null
 if(localBulletinRequest(request))return {mode:'LOCAL' as const,canControl:true}
 if(request.method==='GET'&&tailscaleReadRequest(request))return {mode:'REMOTE_READ_ONLY' as const,canControl:false}
 return null
}
