import { defineConfig } from 'vite';
import { cloudflare } from '@cloudflare/vite-plugin';
import { cp, mkdir } from 'node:fs/promises';

export default defineConfig(({command})=>({
 base:'/',
 server:{host:'0.0.0.0',allowedHosts:['terminal.local'],strictPort:true},
 plugins:[cloudflare({
  viteEnvironment:{name:'server'},inspectorPort:false,
  config:{
   name:'robotic-simulation',main:'./server/index.js',compatibility_date:'2026-05-15',
   assets:{binding:'ASSETS',not_found_handling:'single-page-application',run_worker_first:['/api/*']},
   d1_databases:[{binding:'DB',database_name:'local-studies',database_id:'00000000-0000-4000-8000-000000000000'}],
   r2_buckets:[{binding:'BUCKET',bucket_name:'local-geometry'}],
   ...(command==='serve'?{vars:{LOCAL_DEV_USER:'local-preview-user'}}:{}),
  },
 }),{
  name:'sites-manifest',
  async closeBundle(){
   if(command!=='build')return;
   await mkdir('dist/.openai',{recursive:true});
   await cp('.openai/hosting.json','dist/.openai/hosting.json');
   await cp('drizzle','dist/.openai/drizzle',{recursive:true});
  },
 }],
}));
