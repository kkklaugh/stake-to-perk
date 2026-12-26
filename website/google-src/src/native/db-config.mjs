import {X509Certificate} from 'node:crypto';
export function nativeDbConfig(env,pin){
 if(!pin.dbHost||!pin.dbCaSha256||!env.DYAD_NATIVE_DB_URL||!env.DYAD_NATIVE_DB_CA)throw Error('native-db-unconfigured');
 const u=new URL(env.DYAD_NATIVE_DB_URL);
 const expectedUser='dyad_native_login.bcfukecxfpnwqxndzrna';
 const cert=new X509Certificate(env.DYAD_NATIVE_DB_CA);
 const fp=cert.fingerprint256.replaceAll(':','').toLowerCase();
 if(!['postgres:','postgresql:'].includes(u.protocol)||u.hostname!==pin.dbHost||u.port!==String(pin.dbPort)||
 u.pathname!=='/postgres'||u.search||u.hash||decodeURIComponent(u.username)!==expectedUser||!u.password||
 fp!==pin.dbCaSha256||!cert.ca||env.DYAD_NATIVE_DB_CA.trim()!==cert.toString().trim())throw Error('native-db-unreviewed');
 return {host:pin.dbHost,port:pin.dbPort,user:expectedUser,password:decodeURIComponent(u.password),database:'postgres',
 ssl:{ca:cert.toString(),rejectUnauthorized:true,servername:pin.dbHost},max:2,allowExitOnIdle:true,
 connectionTimeoutMillis:10000,idleTimeoutMillis:10000,statement_timeout:10000};
}
export function scopedPool(pool){
 async function connect(){
  const c=await pool.connect();
  try{
   const r=await c.query("select current_user as current, session_user as session, current_database() as db, r.rolsuper,r.rolbypassrls,r.rolcreaterole,r.rolcreatedb,pg_has_role(current_user,'dyad_native_runtime','MEMBER') as member from pg_roles r where r.rolname=current_user");
   const x=r.rows[0];
   if(r.rows.length!==1||x.current!=='dyad_native_login'||x.session!=='dyad_native_login'||x.db!=='postgres'||x.rolsuper||x.rolbypassrls||x.rolcreaterole||x.rolcreatedb||x.member!==true)throw Error('wrong-db-runtime-role');
   return c;
  }catch(e){c.release(true);throw e;}
 }
 return {connect,async query(q,args){const c=await connect();try{return await c.query(q,args);}finally{c.release();}}};
}
