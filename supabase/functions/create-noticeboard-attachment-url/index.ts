import { createClient } from 'npm:@supabase/supabase-js@2'
import { getPrivilegedApiKey, getPublishableApiKey } from '../_shared/security.ts'

const allowedOrigins=()=> (Deno.env.get('APP_ORIGINS')??'').split(',').map((value)=>value.trim()).filter(Boolean)
const maxTtl=60
function reply(body:unknown,status:number,headers:HeadersInit){return new Response(JSON.stringify(body),{status,headers:{...headers,'Content-Type':'application/json','Cache-Control':'no-store'}})}

export async function createNoticeboardAttachmentUrlHandler(req:Request):Promise<Response>{
  const origin=req.headers.get('origin')??''
  if(!origin||!allowedOrigins().includes(origin))return new Response('Origin is not allowed',{status:403})
  const headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type','Access-Control-Allow-Methods':'POST, OPTIONS','Vary':'Origin'}
  if(req.method==='OPTIONS')return new Response('ok',{headers})
  if(req.method!=='POST')return reply({error:'POST required.'},405,headers)
  const authorization=req.headers.get('authorization')??''
  const url=Deno.env.get('SUPABASE_URL')
  const publishable=getPublishableApiKey()
  const privileged=getPrivilegedApiKey()
  if(!authorization||!url||!publishable||!privileged)return reply({error:'Authenticated service configuration is required.'},401,headers)
  let body:{family_id?:string;attachment_ids?:string[];expires_in?:number}
  try{body=await req.json()}catch{return reply({error:'Invalid request body.'},400,headers)}
  const familyId=body.family_id??''
  const ids=Array.isArray(body.attachment_ids)?[...new Set(body.attachment_ids)]:[]
  const expires=body.expires_in??maxTtl
  if(!/^[0-9a-f-]{36}$/i.test(familyId)||ids.length<1||ids.length>100||ids.some((id)=>!/^[0-9a-f-]{36}$/i.test(id))||!Number.isInteger(expires)||expires<1||expires>maxTtl)return reply({error:'Provide valid attachment IDs and an expiry up to 60 seconds.'},400,headers)
  const caller=createClient(url,publishable,{global:{headers:{Authorization:authorization}},auth:{persistSession:false,autoRefreshToken:false}})
  const {data:{user},error:authError}=await caller.auth.getUser()
  if(authError||!user)return reply({error:'Active authenticated membership required.'},401,headers)
  const service=createClient(url,privileged,{auth:{persistSession:false,autoRefreshToken:false}})
  const {data:rows,error}=await caller.from('family_notice_attachments').select('id,object_path').eq('family_id',familyId).in('id',ids)
  if(error||!rows||rows.length!==ids.length)return reply({error:'One or more attachments are unavailable to this account.'},404,headers)
  const {data:signed,error:signError}=await service.storage.from('family-noticeboard-private').createSignedUrls(rows.map((row)=>row.object_path),expires)
  if(signError||!signed||signed.length!==rows.length||signed.some((row)=>!row.signedUrl))return reply({error:'Private attachment link could not be created.'},500,headers)
  return reply({expires_in:expires,signed_urls:Object.fromEntries(rows.map((row,index)=>[row.id,signed[index].signedUrl]))},200,headers)
}

if(import.meta.main)Deno.serve(createNoticeboardAttachmentUrlHandler)
