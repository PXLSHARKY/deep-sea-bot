require('dotenv').config();

const {
  Client,
  GatewayIntentBits,
  PermissionsBitField,
  ChannelType,
} = require('discord.js');
const fs = require('fs');
const path = require('path');

const TOKEN = process.env.DISCORD_TOKEN;
const TARGET_VOICE_CHANNEL_ID = process.env.DEEP_SEA_CHANNEL_ID;
const STORE_FILE = path.join(__dirname, 'nickname-store.json');

if (!TOKEN) {
  console.error('Missing DISCORD_TOKEN in .env');
  process.exit(1);
}

if (!TARGET_VOICE_CHANNEL_ID) {
  console.error('Missing DEEP_SEA_CHANNEL_ID in .env');
  process.exit(1);
}

const SEA_CREATURES = [
  'Octopus',
  'Stingray',
  'Manta Ray',
  'Sea Turtle',
  'Swordfish',
  'Jellyfish',
  'Seahorse',
  'Clownfish',
  'Pufferfish',
  'Starfish',
  'Dolphin',
  'Whale',
  'Narwhal',
  'Orca',
  'Seal',
  'Walrus',
  'Squid',
  'Cuttlefish',
  'Lobster',
  'Crab',
  'Shrimp',
  'Eel',
  'Hammerhead',
  'Barracuda',
  'Anglerfish',
  'Lionfish',
  'Marlin',
  'Blue Tang',
  'Moorish Idol',
  'Manatee',
];

// Store shape:
// {
//   "guildId-userId": {
//     "originalNickname": string | null,
//     "assignedNickname": string | null
//   }
// }

function ensureStoreFile() {
  try {
    if (!fs.existsSync(STORE_FILE)) {
      fs.writeFileSync(STORE_FILE, JSON.stringify({}, null, 2), 'utf8');
    }
  } catch (error) {
    console.error('Failed to initialize store file:', error);
    process.exit(1);
  }
}

function loadStore() {
  ensureStoreFile();

  try {
    const raw = fs.readFileSync(STORE_FILE, 'utf8');
    return raw.trim() ? JSON.parse(raw) : {};
  } catch (error) {
    console.error('Failed to load store:', error);
    return {};
  }
}

function saveStore(store) {
  try {
    fs.writeFileSync(STORE_FILE, JSON.stringify(store, null, 2), 'utf8');
  } catch (error) {
    console.error('Failed to save store:', error);
  }
}

let nicknameStore = loadStore();

function makeKey(guildId, userId) {
  return `${guildId}-${userId}`;
}

function shuffle(array) {
  const arr = [...array];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function isTargetVoiceChannel(channel) {
  return (
    channel &&
    channel.id === TARGET_VOICE_CHANNEL_ID &&
    (channel.type === ChannelType.GuildVoice || channel.type === ChannelType.GuildStageVoice)
  );
}

async function getTakenNames(channel) {
  const taken = new Set();

  if (!channel?.members) return taken;

  for (const [, member] of channel.members) {
    const currentName = member.nickname || member.displayName || member.user.username;
    if (currentName) {
      taken.add(currentName.toLowerCase());
    }
  }

  return taken;
}

async function pickRandomAvailableSeaCreature(channel) {
  const taken = await getTakenNames(channel);
  const shuffled = shuffle(SEA_CREATURES);

  for (const creature of shuffled) {
    if (!taken.has(creature.toLowerCase())) {
      return creature;
    }
  }

  return null;
}

async function assignSeaNickname(member, channel) {
  const key = makeKey(member.guild.id, member.id);

  if (!nicknameStore[key]) {
    nicknameStore[key] = {
      originalNickname: member.nickname ?? null,
      assignedNickname: null,
    };
    saveStore(nicknameStore);
  }

  const creature = await pickRandomAvailableSeaCreature(channel);

  if (!creature) {
    console.log(`No free sea-creature names available for ${member.user.tag}`);
    return;
  }

  try {
    await member.setNickname(creature, 'Joined Deep Sea voice channel');
    nicknameStore[key].assignedNickname = creature;
    saveStore(nicknameStore);
    console.log(`Assigned ${creature} to ${member.user.tag}`);
  } catch (error) {
    console.error(`Could not assign nickname to ${member.user.tag}:`, error.message);
  }
}

async function restoreNickname(member, reason = 'Left Deep Sea voice channel') {
  const key = makeKey(member.guild.id, member.id);
  const entry = nicknameStore[key];

  if (!entry) return;

  try {
    await member.setNickname(entry.originalNickname, reason);
    console.log(`Restored nickname for ${member.user.tag}`);
  } catch (error) {
    console.error(`Could not restore nickname for ${member.user.tag}:`, error.message);
  } finally {
    delete nicknameStore[key];
    saveStore(nicknameStore);
  }
}

async function startupCleanupForGuild(guild) {
  const channel = guild.channels.cache.get(TARGET_VOICE_CHANNEL_ID);
  const currentlyInside = new Set();

  if (channel?.members) {
    for (const [, member] of channel.members) {
      currentlyInside.add(makeKey(guild.id, member.id));
    }
  }

  for (const key of Object.keys(nicknameStore)) {
    if (!key.startsWith(`${guild.id}-`)) continue;
    if (currentlyInside.has(key)) continue;

    const userId = key.substring(`${guild.id}-`.length);

    try {
      const member = await guild.members.fetch(userId).catch(() => null);

      if (!member) {
        delete nicknameStore[key];
        saveStore(nicknameStore);
        continue;
      }

      await member.setNickname(
        nicknameStore[key].originalNickname,
        'Cleanup restore after restart'
      );

      delete nicknameStore[key];
      saveStore(nicknameStore);
      console.log(`Cleanup restored nickname for ${member.user.tag}`);
    } catch (error) {
      console.error(`Cleanup failed for ${key}:`, error.message);
    }
  }
}

async function syncMembersAlreadyInside(guild) {
  const channel = guild.channels.cache.get(TARGET_VOICE_CHANNEL_ID);
  if (!isTargetVoiceChannel(channel)) return;

  for (const [, member] of channel.members) {
    if (member.user.bot) continue;

    const key = makeKey(guild.id, member.id);

    if (!nicknameStore[key]) {
      nicknameStore[key] = {
        originalNickname: member.nickname ?? null,
        assignedNickname: null,
      };
      saveStore(nicknameStore);

      await assignSeaNickname(member, channel);
    }
  }
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildVoiceStates,
  ],
});

client.once('ready', async () => {
  console.log(`Logged in as ${client.user.tag}`);

  for (const [, guild] of client.guilds.cache) {
    try {
      const me = guild.members.me ?? await guild.members.fetchMe();

      if (!me.permissions.has(PermissionsBitField.Flags.ManageNicknames)) {
        console.log(`Skipping ${guild.name}: missing Manage Nicknames permission`);
        continue;
      }

      await startupCleanupForGuild(guild);
      await syncMembersAlreadyInside(guild);
    } catch (error) {
      console.error(`Startup sync failed for guild ${guild.name}:`, error.message);
    }
  }
});

client.on('voiceStateUpdate', async (oldState, newState) => {
  try {
    const member = newState.member || oldState.member;
    if (!member || member.user.bot) return;

    const guild = member.guild;
    const me = guild.members.me ?? await guild.members.fetchMe();

    if (!me.permissions.has(PermissionsBitField.Flags.ManageNicknames)) {
      return;
    }

    const oldChannel = oldState.channel;
    const newChannel = newState.channel;

    const joinedTarget =
      isTargetVoiceChannel(newChannel) &&
      (!oldChannel || oldChannel.id !== newChannel.id);

    const leftTarget =
      isTargetVoiceChannel(oldChannel) &&
      (!newChannel || newChannel.id !== oldChannel.id);

    if (joinedTarget) {
      await assignSeaNickname(member, newChannel);
      return;
    }

    if (leftTarget) {
      await restoreNickname(member);
    }
  } catch (error) {
    console.error('voiceStateUpdate error:', error);
  }
});

client.login(TOKEN);