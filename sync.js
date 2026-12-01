(function(){
  const cfg=window.APP_CONFIG||{};
  const configured=Boolean(cfg.supabaseUrl&&cfg.supabaseAnonKey&&!cfg.supabaseUrl.includes('SEU-PROJETO')&&!cfg.supabaseAnonKey.includes('SUA_CHAVE'));
  let client=null, session=null, tripId=null, isOwner=false, syncReady=false, savingTimer=null, saveQueue=Promise.resolve(), localRevision=0, lastRemoteUpdatedAt='', offlineDirty=false;
  const statusEl=()=>document.getElementById('syncStatus');
  function status(text){const el=statusEl();if(el)el.textContent=text;const pill=document.getElementById('syncPill');if(pill)pill.textContent=text.startsWith('☁')?'☁ Sincronizado':text.startsWith('⏳')?'⏳ Sincronizando':'● Dados neste aparelho'}
  function showAuthState(){
    const auth=document.getElementById('syncAuth'), signed=document.getElementById('syncSignedIn'), create=document.getElementById('createTripBtn'), invite=document.getElementById('inviteBox'), email=document.getElementById('syncEmail');
    if(auth)auth.hidden=Boolean(session);if(signed)signed.hidden=!session;
    if(email&&session)email.value=session.user.email||'';
    if(create)create.hidden=Boolean(tripId)||!session;
    if(invite)invite.hidden=!tripId||!isOwner;
    const who=document.getElementById('syncUser');if(who&&session)who.textContent=`Conectado como ${session.user.email||'usuário Google'}`;
  }
  function friendlyError(error){return error?.message||'Erro de conexão com o Supabase.'}
  async function signIn(){if(!client)return;const email=document.getElementById('syncEmail').value.trim(),password=document.getElementById('syncPassword').value;if(!email||!password){toast('Informe e-mail e senha.');return}status('⏳ Entrando…');const {error}=await client.auth.signInWithPassword({email,password});if(error)status('● '+friendlyError(error))}
  async function signUp(){if(!client)return;const email=document.getElementById('syncEmail').value.trim(),password=document.getElementById('syncPassword').value,confirmation=document.getElementById('syncPasswordConfirm').value;if(!email||!password||!confirmation){toast('Informe o e-mail e preencha os dois campos de senha.');return}if(password.length<8){toast('Use uma senha com pelo menos 8 caracteres.');return}if(password!==confirmation){toast('As senhas não coincidem.');return}status('⏳ Criando conta…');const {data,error}=await client.auth.signUp({email,password});if(error){status('● '+friendlyError(error));return}if(!data.session)status('● Conta criada. Confirme o e-mail e depois entre.');}
  async function signOut(){if(client)await client.auth.signOut();tripId=null;isOwner=false;syncReady=false;showAuthState();status('● Dados neste aparelho')}
  async function activateSession(nextSession){session=nextSession;tripId=null;isOwner=false;syncReady=false;showAuthState();if(!session){status(configured?'● Entre para sincronizar':'● Configure o Supabase');return}
    status('⏳ Procurando viagem compartilhada…');
    const claim=await client.rpc('claim_trip_invites');if(claim.error){status('● '+friendlyError(claim.error));return}
    const {data:trips,error}=await client.from('trips').select('id,name,owner_id,created_at').order('created_at',{ascending:true});if(error){status('● '+friendlyError(error));return}
    if(!trips?.length){status('● Nenhuma viagem vinculada a esta conta. O proprietário deve criar a viagem ou convidar este e-mail.');showAuthState();return}
    const trip=trips[0];tripId=trip.id;isOwner=trip.owner_id===session.user.id;showAuthState();
    const {data:row,error:readError}=await client.from('trip_data').select('payload,updated_at').eq('trip_id',tripId).maybeSingle();if(readError){status('● '+friendlyError(readError));return}
    if(row?.payload){db={...structuredClone(empty),...row.payload,settings:{...empty.settings,...(row.payload.settings||{})},dayCards:row.payload.dayCards||{},colorPalette:Array.isArray(row.payload.colorPalette)?row.payload.colorPalette:[],airfare:normalizeAirfare(row.payload.airfare)};localStorage.setItem(KEY,JSON.stringify(db));lastRemoteUpdatedAt=row.updated_at||'';render()}
    else {const {error:writeError}=await client.from('trip_data').insert({trip_id:tripId,payload:db});if(writeError){status('● '+friendlyError(writeError));return}}
    syncReady=true;status('☁ Viagem sincronizada');showAuthState();
  }
  async function createSharedTrip(){if(!session||!client)return;status('⏳ Criando viagem compartilhada…');const {data:trip,error}=await client.from('trips').insert({name:db.settings.name||'Minha viagem',owner_id:session.user.id}).select('id,owner_id').single();if(error){status('● '+friendlyError(error));return}const {error:writeError}=await client.from('trip_data').insert({trip_id:trip.id,payload:db});if(writeError){status('● '+friendlyError(writeError));return}tripId=trip.id;isOwner=true;syncReady=true;lastRemoteUpdatedAt=new Date().toISOString();showAuthState();status('☁ Viagem compartilhada criada')}
  async function inviteEditor(){if(!tripId||!isOwner)return;const email=document.getElementById('inviteEmail').value.trim().toLowerCase();if(!email){toast('Informe o e-mail usado pela sua esposa no cadastro.');return}if(email===session.user.email?.toLowerCase()){toast('Use outro e-mail, diferente do seu.');return}const {error}=await client.from('trip_members').insert({trip_id:tripId,invited_email:email,role:'editor'});if(error){status('● '+friendlyError(error));return}status('☁ Convite registrado. Ela deve criar a conta com esse e-mail e entrar no app.');toast('Convite enviado!')}
  function queueRemoteSave(){if(!syncReady||!tripId)return;localRevision++;if(!navigator.onLine){offlineDirty=true;return}clearTimeout(savingTimer);savingTimer=setTimeout(()=>{savingTimer=null;const revision=localRevision,snapshot=structuredClone(db);status('⏳ Sincronizando…');saveQueue=saveQueue.then(async()=>{if(!syncReady||!tripId)return;const {data,error}=await client.from('trip_data').upsert({trip_id:tripId,payload:snapshot,updated_at:new Date().toISOString()},{onConflict:'trip_id'}).select('updated_at').single();if(error){offlineDirty=true;status('● Salvamento online falhou: '+friendlyError(error));return}lastRemoteUpdatedAt=data?.updated_at||new Date().toISOString();if(revision===localRevision){offlineDirty=false;status('☁ Viagem sincronizada')}}).catch(e=>status('● '+friendlyError(e)))},650)}
  async function pullRemote(){if(!syncReady||!tripId||!navigator.onLine||savingTimer)return;const {data,error}=await client.from('trip_data').select('payload,updated_at').eq('trip_id',tripId).maybeSingle();if(error){status('● Falha ao atualizar: '+friendlyError(error));return}if(data?.payload&&data.updated_at&&data.updated_at>lastRemoteUpdatedAt){db={...structuredClone(empty),...data.payload,settings:{...empty.settings,...(data.payload.settings||{})},dayCards:data.payload.dayCards||{},colorPalette:Array.isArray(data.payload.colorPalette)?data.payload.colorPalette:[],airfare:normalizeAirfare(data.payload.airfare)};localStorage.setItem(KEY,JSON.stringify(db));lastRemoteUpdatedAt=data.updated_at;render();status('☁ Atualizado com alterações compartilhadas')}}
  window.syncSignIn=signIn;window.syncSignUp=signUp;window.syncSignOut=signOut;window.createSharedTrip=createSharedTrip;window.inviteEditor=inviteEditor;window.queueRemoteSave=queueRemoteSave;
  window.addEventListener('online',()=>{if(session&&syncReady){if(offlineDirty){status('⏳ Conexão restaurada; enviando alterações locais…');queueRemoteSave()}else pullRemote()}});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)pullRemote()});setInterval(pullRemote,20000);
  if(!configured){status('● Sincronização não configurada neste site');const auth=document.getElementById('syncAuth'),help=document.getElementById('syncSetupHelp');if(auth)auth.hidden=true;if(help)help.hidden=false;return}
  if(!window.supabase?.createClient){status('● Não foi possível carregar o cliente Supabase. Confira a conexão.');return}
  client=window.supabase.createClient(cfg.supabaseUrl,cfg.supabaseAnonKey);
  client.auth.getSession().then(({data,error})=>{if(error)status('● '+friendlyError(error));else activateSession(data.session)});
  client.auth.onAuthStateChange((_event,nextSession)=>{if(nextSession?.user.id!==session?.user.id||!nextSession)activateSession(nextSession)});
})();



