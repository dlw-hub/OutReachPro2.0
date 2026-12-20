import {db,suppress} from '../../lib/db.mjs';
export function GET(){return new Response('<form method="post"><button>Unsubscribe</button></form>',{headers:{'Content-Type':'text/html','Referrer-Policy':'no-referrer'}})}
export function POST(req){const t=new URL(req.url).searchParams.get('t')||'';const c=db.prepare('SELECT email FROM contacts WHERE unsubscribe=?').get(t);if(c)suppress(c.email,'unsubscribed');return new Response('Request processed')}
