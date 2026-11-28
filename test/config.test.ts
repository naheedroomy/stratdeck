import {describe,it,expect} from 'vitest';import {mkdtemp,writeFile,rm} from 'node:fs/promises';import {join} from 'node:path';import {tmpdir} from 'node:os';import {inScope,loadConfig,readCategoryIds} from '../src/core/config.js';
const env={DISCORD_GUILD_ID:'123',DISCORD_EXCLUDED_CHANNEL_IDS:'20',DISCORD_BOT_TOKEN:'fixture-only-token',SESSION_SECRET:'x'.repeat(32)};
describe('configuration scope',()=>{it('loads selected categories from text and ignores deprecated environment input',async()=>{const dir=await mkdtemp(join(tmpdir(),'stratdeck-categories-'));const path=join(dir,'categories.txt');try{await writeFile(path,'# selected\n10\n\n11 # comment\n');const c=loadConfig({...env,DISCORD_INCLUDED_CATEGORY_IDS:'*'},path);expect([...c.includedCategoryIds]).toEqual(['10','11']);expect(inScope({id:'19',categoryId:'10'},c)).toBe(true);expect(inScope({id:'20',categoryId:'10'},c)).toBe(false);expect(inScope({id:'21',categoryId:'90'},c)).toBe(false);expect(inScope({id:'22',categoryId:null},c)).toBe(false);}finally{await rm(dir,{recursive:true,force:true});}});
 it.each(['', '# no categories\n#10\n\n'])('allows zero selected categories in %j without admitting any channel',async contents=>{
  const dir=await mkdtemp(join(tmpdir(),'stratdeck-categories-'));const path=join(dir,'categories.txt');
  try{await writeFile(path,contents);const c=loadConfig({...env,DISCORD_INCLUDED_CATEGORY_IDS:'*'},path);expect(c.includedCategoryIds.size).toBe(0);expect(inScope({id:'19',categoryId:'10'},c)).toBe(false);}
  finally{await rm(dir,{recursive:true,force:true});}
 });
 it('still fails closed for missing or malformed category files',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'stratdeck-categories-'));const path=join(dir,'categories.txt');
  try{expect(()=>readCategoryIds(path)).toThrow(/Unable to read/);for(const contents of ['12\ninvalid\n','*\n']){await writeFile(path,contents);expect(()=>readCategoryIds(path)).toThrow(/snowflakes/);}}
  finally{await rm(dir,{recursive:true,force:true});}
 });
});
