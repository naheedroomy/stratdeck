import {Client,GatewayIntentBits,Partials,ChannelType,Message,PermissionFlagsBits} from 'discord.js';import type {SourceMessage} from '../core/types.js';import type {DiscordSource} from './sync.js';
export class DiscordClient implements DiscordSource {
 private client?:Client;
 private channelSnapshot?:ReturnType<DiscordClient['fetchReadableChannels']>;
 constructor(private guildId:string){}
 async start(token:string,bind:(client:Client)=>void){
  // discord.js destroys the SDK client if login fails; a retry needs a fresh one.
  const client=new Client({intents:[GatewayIntentBits.Guilds,GatewayIntentBits.GuildMessages,GatewayIntentBits.MessageContent],partials:[Partials.Channel,Partials.Message,Partials.GuildMember]});
  this.client=client;
  bind(client);
  await client.login(token);
 }
 async destroy(){await this.client?.destroy();}
 async guild(guildIdOverride?:string){const client=this.client;if(!client)throw new Error('Discord client has not started');const targetId=guildIdOverride??this.guildId;const cached=client.guilds.cache.get(targetId);return cached?.available?cached:await client.guilds.fetch({guild:targetId,force:true});}
 private async fetchReadableChannels(){
  const guild=await this.guild();
  const [channels,member]=await Promise.all([guild.channels.fetch(),guild.members.me??guild.members.fetchMe()]);
  return channels.filter(channel=>{
   if(channel?.type===ChannelType.GuildCategory)return channel.permissionsFor(member).has(PermissionFlagsBits.ViewChannel);
   return channel?.type===ChannelType.GuildText&&channel.permissionsFor(member).has([PermissionFlagsBits.ViewChannel,PermissionFlagsBits.ReadMessageHistory]);
  });
 }
 private readableChannels(){
  // Reconciliation needs both kinds from the same permission-checked inventory.
  return this.channelSnapshot??=this.fetchReadableChannels().finally(()=>{this.channelSnapshot=undefined;});
 }
 async categories(){const guild=await this.guild();return [...(await this.readableChannels()).values()].flatMap(c=>c?.type===ChannelType.GuildCategory?[{id:c.id,name:c.name,position:c.position,...(c.permissionOverwrites?{isPrivate:Boolean(c.permissionOverwrites.cache?.get(guild.id)?.deny?.has(PermissionFlagsBits.ViewChannel))}:{})}]:[]).sort((a,b)=>a.position-b.position);}
 async channels(){const channels=await this.readableChannels();return [...channels.values()].flatMap(c=>c?.type===ChannelType.GuildText&&c.parentId!==null&&channels.get(c.parentId)?.type===ChannelType.GuildCategory?[{id:c.id,categoryId:c.parentId,name:c.name,position:c.position}]:[]).sort((a,b)=>a.position-b.position);}
 async history(channelId:string){const guild=await this.guild();const channel=await guild.channels.fetch(channelId);if(!channel||channel.type!==ChannelType.GuildText)throw new Error('Configured strategy channel is not readable text');const found:SourceMessage[]=[];let before:string|undefined;while(true){const page=await channel.messages.fetch({limit:100,...(before?{before}:{})});if(page.size===0)break;found.push(...page.map(serialize));before=page.last()?.id;if(page.size<100)break;}return found;}
 async message(channelId:string,messageId:string){const guild=await this.guild();const channel=await guild.channels.fetch(channelId);if(!channel||channel.type!==ChannelType.GuildText)throw new Error('Channel unavailable');try{return serialize(await channel.messages.fetch({message:messageId,force:true}));}catch(error){if((error as any)?.code===10008)return null;throw error;}}
}
function serialize(m:Message):SourceMessage{return {id:m.id,channelId:m.channelId,createdAt:m.createdAt.toISOString(),editedAt:m.editedAt?.toISOString()??null,authorId:m.author.id,authorBot:m.author.bot,webhookId:m.webhookId,content:m.content,attachments:[...m.attachments.values()].map(a=>({id:a.id,filename:a.name??'attachment',contentType:a.contentType,size:a.size,url:a.url,description:a.description}))};}
