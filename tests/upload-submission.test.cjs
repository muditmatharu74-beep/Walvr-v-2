const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const ts=require('typescript');
function load(file,mocks,globals={}){
 const mod={exports:{}};
 const source=ts.transpileModule(fs.readFileSync(path.join(__dirname,'..',file),'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 vm.runInNewContext(source,{module:mod,exports:mod.exports,require:id=>{if(!(id in mocks))throw Error(id);return mocks[id]},...globals});
 return mod.exports;
}
const upload=load('src/lib/rendering/upload.ts',{});
const responses=load('src/lib/rendering/submission-response.ts',{},{AbortController,setTimeout,clearTimeout});
function setup(reply, timeoutMs, profiles){
 const state=['caption',{name:'song.mp3',type:'audio/mpeg',size:500},'Song','',[],{id:'template',background_type:'dark-solid'},'clean-neon',false,false,'','pro',10000];
 if(profiles){state[10]='';state[11]=null}
 const effects=[];
 const refs=[];let index=0,refIndex=0;
 const calls={uploads:0,rows:0,requests:0,navigation:[]};
 const react={useState:initial=>{const i=index++;if(state[i]===undefined)state[i]=initial;return[state[i],value=>state[i]=value]},
  useRef:initial=>{const i=refIndex++;return refs[i]??(refs[i]={current:initial})},useEffect:fn=>effects.push(fn)};
 const supabase={auth:{getUser:async()=>({data:{user:{id:'owner'}}})},storage:{from:()=>({upload:async(_path,file,options)=>{calls.uploadedType=options.contentType;calls.uploadedFile=file;calls.uploadedPath=_path;calls.uploads++;return{error:null}},getPublicUrl:()=>({data:{publicUrl:'https://audio.test/song.mp3'}})})},
  from:()=>({select:()=>({eq:()=>({single:async()=>{const r=profiles.shift();if(r instanceof Error)throw r;return r},order:async()=>({data:[{id:'template',plan_required:'free'}]})})}),insert:()=>({select:()=>({single:async()=>{calls.rows++;return{data:{id:'video'},error:null}}})})})};
 const jsx=(type,props)=>({type,props});
 const page=load('src/app/(dashboard)/upload/page.tsx',{
  '@/lib/rendering/clip-audio':{makeClipFile:async()=>({name:'selected-clip.wav',type:'audio/wav',size:500})},
  react,'react/jsx-runtime':{jsx,jsxs:jsx},'next/navigation':{useRouter:()=>({push:url=>calls.navigation.push(url)})},
  '@/lib/supabase/client':{createClient:()=>supabase},'@/lib/rendering/upload':{...upload},
  '@/lib/rendering/submission-response':{...responses,submitAndConfirm:(fetcher,request)=>responses.submitAndConfirm(fetcher,request,timeoutMs)},'@/components/NeonCaptionPreview':{NeonCaptionPreview:()=>null},
  '@/lib/rendering/neon-captions':{creditCost:()=>200,isNeonStyle:()=>true},
 },{crypto:require('node:crypto'),fetch:async()=>{calls.requests++;return reply()}}).default;
 function render(){index=0;refIndex=0;return page()}
 function find(tree,match){if(!tree||typeof tree!=='object')return;if(match(tree))return tree;
  for(const child of [tree.props?.children].flat(Infinity)){const result=find(child,match);if(result)return result}}
 const button=(tree,label)=>find(tree,node=>node.type==='button'&&node.props.children===label);
 return{render,find,button,calls,state,loadAccount:async()=>{effects[1]();await new Promise(resolve=>setImmediate(resolve))}};
}
test('the real upload page replaces Create with Dashboard after a lost response',async()=>{
 for(const reply of [()=>{throw new TypeError('Failed to fetch')},()=>Response.json({error:'Processing failed'},{status:500})]){
  const s=setup(reply);await s.button(s.render(),'Create Video →').props.onClick();
  const next=s.render();assert.equal(s.button(next,'Create Video →'),undefined);
  s.button(next,'Check Dashboard →').props.onClick();
  assert.equal(s.calls.uploads,1);assert.equal(s.calls.rows,1);assert.equal(s.calls.requests,1);
  assert.deepEqual(s.calls.navigation,['/dashboard']);
 }
});
test('the upload page still allows correcting a clear pre-submission rejection',async()=>{
 const s=setup(()=>Response.json({error:'Not enough credits'},{status:403}));
 await s.button(s.render(),'Create Video →').props.onClick();
 assert.ok(s.button(s.render(),'Create Video →'));assert.equal(s.calls.navigation.length,0);
});

test('a stalled Create attempt unlocks dashboard navigation but never a second submission',async()=>{
 const s=setup(()=>new Promise(()=>{}),10);
 await s.button(s.render(),'Create Video →').props.onClick();
 assert.equal(s.button(s.render(),'Create Video →'),undefined);
 s.button(s.render(),'Check Dashboard →').props.onClick();
 assert.equal(s.calls.requests,1);assert.equal(s.calls.rows,1);assert.equal(s.calls.uploads,1);
 assert.deepEqual(s.calls.navigation,['/dashboard']);
});

test('account lookup errors block Create, report the problem, and recover on explicit retry',async()=>{
 for(const failure of [{data:null,error:{message:'offline'}},new Error('offline'),{data:{plan:'free',credits:null}}]){
  const s=setup(()=>Response.json({success:true,renderId:'r'}),undefined,
   [failure,{data:{plan:'pro',credits:300}}]);
  s.render();
  await s.loadAccount();
  let tree=s.render();
  assert.equal(s.state[11],null);
  assert.equal(s.button(tree,'Create Video →').props.disabled,true);
  await s.button(tree,'Create Video →').props.onClick();
  assert.equal(s.calls.uploads,0);
  await s.button(tree,'Retry account loading').props.onClick();
  tree=s.render();
  assert.equal(s.state[11],300);
  assert.equal(s.button(tree,'Create Video →').props.disabled,false);
  assert.equal(s.button(tree,'Retry account loading'),undefined);
 }
});

test('invalid metadata and audio are rejected before uploading or creating a pending row',async()=>{
 for(const change of [
  state=>state[2]='   ',state=>state[2]='a'.repeat(301),state=>state[3]='a'.repeat(301),
  state=>state[1]={name:'song.exe',size:100},state=>state[1]={name:'song.mp3',size:0},
  state=>state[1]={name:'song.mp3',size:25000001}
 ]){
  const s=setup(()=>Response.json({success:true,renderId:'r'}));
  change(s.state);
  await s.button(s.render(),'Create Video →').props.onClick();
  assert.equal(s.calls.uploads,0);assert.equal(s.calls.rows,0);assert.equal(s.calls.requests,0);
  assert.ok(s.state[9]);
 }
});
test('a known insufficient balance refreshes the account without uploading',async()=>{
 const s=setup(()=>Response.json({success:true,renderId:'r'}),undefined,[{data:{plan:'pro',credits:100}}]);
 s.state[10]='pro';s.state[11]=100;
 await s.button(s.render(),'Create Video →').props.onClick();
 assert.equal(s.calls.uploads,0);assert.equal(s.calls.rows,0);assert.equal(s.calls.requests,0);
 await new Promise(resolve=>setImmediate(resolve));
});
test('Studio accounts supported by the server also load on the upload page',async()=>{
 const s=setup(()=>Response.json({success:true,renderId:'r'}),undefined,[{data:{plan:'studio',credits:1000}}]);
 s.render();await s.loadAccount();
 assert.equal(s.state[10],'studio');assert.equal(s.state[11],1000);
 assert.equal(s.button(s.render(),'Create Video →').props.disabled,false);
});

test('Create uploads the selected clip instead of the original file',async()=>{
 const s=setup(()=>Response.json({success:true,renderId:'r'}));
 s.state[13]=true;s.state[14]='12';s.state[15]='32';
 await s.button(s.render(),'Create Video →').props.onClick();
 assert.equal(s.calls.uploadedFile?.name,'selected-clip.wav');
 assert.deepEqual(s.calls.navigation,['/dashboard']);
});

test('supported source formats submit under a normalized extension',async()=>{
 for(const ext of ['mp3','MP4','wav','M4A']){
  const s=setup(()=>Response.json({success:true,renderId:'r'}));
  const file={name:'track.'+ext,type:ext==='mp3'?'audio/mpeg':ext==='wav'?'audio/wav':'audio/mp4',size:25000000};
  s.state[1]=file;
  await s.button(s.render(),'Create Video →').props.onClick();
  assert.equal(s.calls.uploadedFile,file);
  assert.match(s.calls.uploadedPath,new RegExp('^owner/[a-f0-9-]{36}[.]'+ext.toLowerCase()+'$'));
  assert.equal(s.calls.requests,1);
 }
});

test('wrong format, empty files, and oversized uploads report specific fixes before posting',async()=>{
 for(const [name,size,message] of [
  ['wav',10,/type isn't supported/],['track.flac',100,/type isn't supported/],
  ['track.wav',0,/file is empty/],['track.m4a',25000001,/exceeds 25 MB/]
 ]){
  const s=setup(()=>Response.json({success:true,renderId:'r'}));
  s.state[1]={name,size};
  await s.button(s.render(),'Create Video →').props.onClick();
  assert.match(s.state[9],message);
  assert.equal(s.calls.uploads+s.calls.rows+s.calls.requests,0);
 }
});

test('the file picker preserves a clear rejection and can retry the same filename',()=>{
 const s=setup(()=>Response.json({success:true,renderId:'r'}));
 s.state[0]='upload';s.state[1]=null;
 const select=file=>{
  const picker=s.find(s.render(),node=>node.props?.id==='file-input');
  const input={files:[file],value:file.name};
  picker.props.onChange({target:input,currentTarget:input});
  assert.equal(input.value,'');
 };
 select({name:'sample.wav',size:0});
 assert.equal(s.state[1],null);
 assert.match(s.state[9],/file is empty/);
 const form=s.find(s.render(),node=>node.type==='form');
 form.props.onSubmit({preventDefault(){}});
 assert.equal(s.state[0],'upload');
 assert.match(s.state[9],/file is empty/);
 select({name:'sample.wav',size:8192});
 assert.equal(s.state[1].name,'sample.wav');
 assert.equal(s.state[9],'');
 s.find(s.render(),node=>node.type==='form').props.onSubmit({preventDefault(){}});
 assert.equal(s.state[0],'template');
 assert.equal(s.calls.uploads+s.calls.rows+s.calls.requests,0);
});

test('normalizes browser audio types to the preview storage allowlist',async()=>{
 for(const [name,type,expected] of [
  ['track.mp3','audio/mp3','audio/mpeg'],
  ['track.wav','audio/vnd.wave','audio/wav'],
  ['track.M4A','audio/x-m4a','audio/mp4'],
  ['track.mp4','audio/mp4','audio/mp4'],
  ['track.m4a','application/octet-stream','audio/mp4'],
 ]){
  const s=setup(()=>Response.json({success:true,renderId:'r'}));
  const bytes=Uint8Array.of(1,2,3,4);
  s.state[1]=new (require('node:buffer').File)([bytes],name,{type});
  await s.button(s.render(),'Create Video →').props.onClick();
  assert.equal(s.calls.uploadedType,expected);
  assert.equal(s.calls.uploadedFile.type,expected);
  assert.deepEqual(new Uint8Array(await s.calls.uploadedFile.arrayBuffer()),bytes);
  assert.equal(s.calls.requests,1);
 }
});

test('video MP4 and mismatched declared audio are rejected before storage',async()=>{
 for(const [type,message] of [['video/mp4',/not a video/],['audio/wav',/doesn't match/]]){
  const s=setup(()=>Response.json({success:true,renderId:'r'}));
  s.state[1]={name:'track.mp4',type,size:1000};
  await s.button(s.render(),'Create Video →').props.onClick();
  assert.match(s.state[9],message);
  assert.equal(s.calls.uploads+s.calls.rows+s.calls.requests,0);
 }
});
