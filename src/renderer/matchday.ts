export interface MatchdayFrame {
  id: string;
  revision: number;
  state: Record<string, unknown> & { rev: number; theme: Record<string, unknown> };
}
export interface MatchdayReadClient {
  matchdayWidget(id: string, signal: AbortSignal): Promise<string>;
  matchdayFrame(id: string, signal: AbortSignal): Promise<MatchdayFrame>;
  matchdayLogo(id: string, logo: string, signal: AbortSignal): Promise<Blob>;
}
export class MatchdayHTTPError extends Error {
  constructor(public readonly status: number){super(`Matchday HTTP ${status}`);}
}
export const matchdayIDPattern = /^match-[a-z2-7]{26}$/;
const path = '/api/v1/device/plugins/com.whysignage.matchday/assets/widget/index.html#';
export function matchdayIDFromPlaylistURL(value: string): string | undefined {
  if (!value.startsWith(path)) return;
  const id = value.slice(path.length);
  return matchdayIDPattern.test(id) ? id : undefined;
}
export async function boundedMatchdayBody(res: Response, max: number): Promise<Uint8Array<ArrayBuffer>> {
  if (!res.ok) throw new MatchdayHTTPError(res.status);
  if (!res.body || Number(res.headers.get('Content-Length') || 0) > max) throw new Error('Invalid Matchday response');
  const reader = res.body.getReader();
  const data = new Uint8Array(max);
  let length = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      if (length + part.value.length > max) throw new Error('Matchday response too large');
      data.set(part.value,length);length+=part.value.length;
    }
  } catch(e) { void reader.cancel().catch(()=>{});throw e; }
  finally { reader.releaseLock(); }
  return data.slice(0,length);
}

const guard = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src blob: data:; connect-src 'none'; form-action 'none'; base-uri 'none'">`;
const withBudget = async <T>(lifetime: AbortSignal, task: (s: AbortSignal)=>Promise<T>):Promise<T> => {
  const request = new AbortController();
  const stop = ()=>request.abort();
  lifetime.addEventListener('abort',stop,{once:true});
  if(lifetime.aborted)stop();
  const timer = setTimeout(stop,3200);
  try { return await task(request.signal); }
  finally { clearTimeout(timer);lifetime.removeEventListener('abort',stop); }
};

/** Only for the exact Matchday entry point from a verified playlist.
 * The installed widget is fetched by the player and gets a private, read-only
 * channel. No signature, auth header, URL or network access enters the widget.
 */
export function mountMatchday(container: HTMLElement, id: string, client: MatchdayReadClient): ()=>void {
  const lifetime = new AbortController();
  const status = document.createElement('p');
  status.textContent='Matchday · connessione…';
  container.replaceChildren(status);
  let port: MessagePort | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const delivered = new Set<string>();
  let lastFrame: number | undefined;
  const clear = () => {
    lastFrame = undefined;
    delivered.clear();
    port?.postMessage({type:'matchday:clear'});
  };
  const draw = async () => {
    if(lifetime.signal.aborted||!port)return;
    try {
      const data = await withBudget(lifetime.signal, s=>client.matchdayFrame(id,s));
      if(data.id!==id||!data.state||typeof data.state.rev!=='number'||!data.state.theme) throw new Error('Invalid Matchday frame');
      const active = ['homeLogo','awayLogo','sponsorLogo'].map(k=>data.state.theme[k])
        .filter((l): l is string=>typeof l==='string'&&/^\d{1,15}-[0-9a-f]{32}\.png$/.test(l));
      for(const old of delivered)if(!active.includes(old))delivered.delete(old);
      const images: [string,Blob][]=[];
      await Promise.all([...new Set(active)].filter(x=>!delivered.has(x)).map(async key=>{
        try { const image=await withBudget(lifetime.signal,s=>client.matchdayLogo(id,key,s));images.push([key,image]); }
        catch { /* Continue without one unavailable image. */ }
      }));
      if(!lifetime.signal.aborted){
        lastFrame = Date.now();
        port?.postMessage({type:'matchday:state',state:data.state,images});
        images.forEach(([key])=>delivered.add(key));
      }
    } catch(e) {
      const denied = e instanceof MatchdayHTTPError && [401,403,404].includes(e.status);
      if (denied || (lastFrame !== undefined && Date.now() - lastFrame >= 5000)) clear();
    } finally { if(!lifetime.signal.aborted)timer=setTimeout(()=>void draw(),750); }
  };
  const open = async () => {
    if(lifetime.signal.aborted)return;
    try {
      const html=await withBudget(lifetime.signal,s=>client.matchdayWidget(id,s));
      if(lifetime.signal.aborted)return;
      const frame=document.createElement('iframe');
      frame.title='Matchday scoreboard';frame.setAttribute('sandbox','allow-scripts');
      frame.style.cssText='width:100%;height:100%;border:0';
      frame.addEventListener('load',()=>{
        if(lifetime.signal.aborted||!frame.contentWindow)return;
        const channel=new MessageChannel();
        // srcdoc has an opaque origin; this one-time transfer is to this sandbox's WindowProxy only.
        frame.contentWindow.postMessage({type:'whysignage:matchday:connect'},'*',[channel.port2]);
        port=channel.port1;void draw();
      },{once:true,signal:lifetime.signal});
      frame.srcdoc=guard+html;
      container.replaceChildren(frame);
    } catch {
      if(!lifetime.signal.aborted){
        status.textContent='Matchday · tabellone non disponibile';
        timer=setTimeout(()=>void open(),3000);
      }
    }
  };
  void open();
  return ()=>{lifetime.abort();if(timer)clearTimeout(timer);port?.close();};
}
