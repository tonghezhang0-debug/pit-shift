const text = new TextEncoder();

export function cookieValue(request: Request, name: string): string {
 const pair=(request.headers.get("cookie")||"").split(";").map(s=>s.trim()).find(s=>s.startsWith(name+"="));
 return pair?pair.slice(name.length+1):"";
}

export function cookie(request: Request, name: string, value: string, maxAge: number): string {
 const secure=new URL(request.url).protocol==="https:"?"; Secure":"";
 return name+"="+value+"; Max-Age="+maxAge+"; Path=/; HttpOnly; SameSite=Strict"+secure;
}

export const hash = async (value: string): Promise<string> =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",text.encode(value)))).map(n=>n.toString(16).padStart(2,"0")).join("");

async function equal(a: string, b: string): Promise<boolean> {
 const [left,right]=await Promise.all([hash(a),hash(b)]);
 let diff=0;
 for(let i=0;i<left.length;i++)diff|=left.charCodeAt(i)^right.charCodeAt(i);
 return diff===0;
}

export async function authorized(req: Request, db: D1Database): Promise<boolean> {
 const token=cookieValue(req,"pit_developer");
 if(!/^[\da-f-]{36}$/i.test(token))return false;
 return !!(await db.prepare("SELECT 1 AS allowed FROM developer_sessions WHERE id=? AND expires>?").bind(await hash(token),Date.now()).first());
}

export interface SignInResult {
 status: number;
 error?: string;
 cookie?: string;
}

type PasscodeEnv = { DB?: D1Database; PIT_DEVELOPER_PASSCODE?: string };

// Checks a passcode with the per-address throttle (10 tries per 10 minutes) and a constant-time comparison.
// A correct passcode clears this address's attempt count, so a valid caller never locks itself out.
export async function checkPasscode(req: Request, env: PasscodeEnv, passcode: unknown): Promise<{ status: number; error?: string }> {
 if(!env.PIT_DEVELOPER_PASSCODE)return {status:503,error:"Developer sign-in is temporarily unavailable."};
 const now=Date.now(),bucket=Math.floor(now/600000),addr=req.headers.get("cf-connecting-ip")||"local";
 const id=await hash("attempt:"+bucket+":"+addr),db=env.DB!;
 const attempt=await db.prepare("INSERT INTO developer_attempts(id,count,expires) VALUES(?,1,?) ON CONFLICT(id) DO UPDATE SET count=count+1 RETURNING count").bind(id,(bucket+1)*600000).first<{count:number}>();
 if((attempt?.count??0)>10)return {status:429,error:"Too many attempts. Try again in ten minutes."};
 if(typeof passcode!=="string"||passcode.length>160||!(await equal(passcode,env.PIT_DEVELOPER_PASSCODE)))return {status:403,error:"That passcode didn’t match. Try again."};
 await db.prepare("DELETE FROM developer_attempts WHERE expires<=? OR id=?").bind(now,id).run();
 return {status:200};
}

export async function signIn(req: Request, env: PasscodeEnv, passcode: unknown): Promise<SignInResult> {
 const check=await checkPasscode(req,env,passcode);
 if(check.error)return check;
 const db=env.DB!,now=Date.now(),token=crypto.randomUUID(),ttl=4*60*60;
 await db.batch([db.prepare("DELETE FROM developer_sessions WHERE expires<=?").bind(now),db.prepare("INSERT INTO developer_sessions(id,expires) VALUES(?,?)").bind(await hash(token),now+ttl*1000)]);
 return {status:200,cookie:cookie(req,"pit_developer",token,ttl)};
}

export async function signOut(req: Request, db: D1Database): Promise<string> {
 const token=cookieValue(req,"pit_developer");
 if(token)await db.prepare("DELETE FROM developer_sessions WHERE id=?").bind(await hash(token)).run();
 return cookie(req,"pit_developer","",0);
}
