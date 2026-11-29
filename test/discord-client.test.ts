import {ChannelType,Client,Collection,PermissionFlagsBits,PermissionsBitField} from 'discord.js';
import {afterEach,expect,it,vi} from 'vitest';
import {DiscordClient} from '../src/discord/client.js';

afterEach(()=>vi.restoreAllMocks());

it('uses a fresh gateway client after login failure and filters category and child permissions',async()=>{
 const discord=new DiscordClient('1');
 const firstError=new Error('offline');
 const login=vi.spyOn(Client.prototype,'login').mockRejectedValueOnce(firstError).mockResolvedValueOnce('fixture');
 const bind=vi.fn<(client:Client)=>void>();
 let canViewCategory=false;
 let canReadHistory=false;
 const view=PermissionFlagsBits.ViewChannel;
 const history=PermissionFlagsBits.ReadMessageHistory;
 const category={id:'2',name:'Restricted',position:0,type:ChannelType.GuildCategory,permissionsFor:()=>new PermissionsBitField(canViewCategory?view:0n)};
 const channel={id:'3',name:'Strategy',position:0,type:ChannelType.GuildText,parentId:'2',permissionsFor:()=>new PermissionsBitField(canReadHistory?view|history:view)};
 const fetch=vi.fn(async()=>new Collection([[category.id,category],[channel.id,channel]] as const));
 vi.spyOn(discord,'guild').mockResolvedValue({channels:{fetch},members:{me:{id:'5'}}} as unknown as Awaited<ReturnType<DiscordClient['guild']>>);
 try{
  await expect(discord.start('fixture',bind)).rejects.toThrow(firstError);
  await discord.start('fixture',bind);
  expect(login).toHaveBeenCalledTimes(2);
  expect(bind.mock.calls[0]?.[0]).not.toBe(bind.mock.calls[1]?.[0]);
  expect(await Promise.all([discord.categories(),discord.channels()])).toEqual([[],[]]);
  expect(fetch).toHaveBeenCalledTimes(1);
  canReadHistory=true;
  expect(await discord.channels()).toEqual([]); // Child access does not bypass its parent.
  canViewCategory=true;
  canReadHistory=false;
  expect(await Promise.all([discord.categories(),discord.channels()])).toEqual([[{id:'2',name:'Restricted',position:0}],[]]);
  canReadHistory=true;
  expect(await discord.channels()).toEqual([{id:'3',categoryId:'2',name:'Strategy',position:0}]);
 }finally{
  for(const [client] of bind.mock.calls)await client.destroy();
 }
});
