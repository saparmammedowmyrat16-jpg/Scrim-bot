require("dotenv").config();

const {
  Client,
  GatewayIntentBits,
  Partials,
  PermissionsBitField,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  Events,
} = require("discord.js");
const fs = require("node:fs");
const path = require("node:path");

const TOKEN = process.env.DISCORD_TOKEN;
const PREFIX = "fr!";
const DATA_FILE = path.join(__dirname, "confirmations.json");
const MAX_TIMEOUT = 2_000_000_000;

if (!TOKEN) {
  console.error("DISCORD_TOKEN bulunamadı. Tokeni .env dosyasına veya hosting Secrets alanına ekle.");
  process.exit(1);
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers,
  ],
  partials: [Partials.Message, Partials.Channel, Partials.GuildMember, Partials.Reaction],
});

let activeConfirmations = loadConfirmations();

function loadConfirmations() {
  try {
    if (fs.existsSync(DATA_FILE)) return JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  } catch (error) {
    console.error("Onay verileri okunamadı:", error);
  }
  return {};
}

function saveConfirmations() {
  fs.writeFileSync(DATA_FILE, JSON.stringify(activeConfirmations, null, 2));
}

function isAdmin(member) {
  return Boolean(member?.permissions?.has(PermissionsBitField.Flags.Administrator));
}

function errorEmbed(message) {
  return new EmbedBuilder().setColor(0xD64545).setDescription(`❌ ${message}`);
}

function successEmbed(message) {
  return new EmbedBuilder().setColor(0x2EAD65).setDescription(`✅ ${message}`);
}

function makeConfirmRow(confirmId, confirmLabel, cancelId, cancelLabel = "İptal") {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(confirmId).setLabel(confirmLabel).setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(cancelId).setLabel(cancelLabel).setStyle(ButtonStyle.Secondary),
  );
}

// Kanal geçmişinin tamamını 100'lük sayfalarla tarar.
async function fetchAllMessages(channel) {
  const all = new Map();
  let before;
  while (true) {
    const options = { limit: 100 };
    if (before) options.before = before;
    const batch = await channel.messages.fetch(options);
    if (batch.size === 0) break;
    for (const [id, message] of batch) all.set(id, message);
    if (batch.size < 100) break;
    before = batch.last().id;
  }
  return all;
}

async function replyAdminOnly(message) {
  return message.reply({ embeds: [errorEmbed("Bu komutu yalnızca sunucu yöneticileri kullanabilir.")] });
}

client.once(Events.ClientReady, (readyClient) => {
  console.log(`${readyClient.user.tag} aktif. Prefix: ${PREFIX}`);
  for (const [key, record] of Object.entries(activeConfirmations)) {
    if (record.status === "active") scheduleConfirmationEnd(key, record);
  }
});

client.on(Events.MessageCreate, async (message) => {
  if (!message.guild || message.author.bot || !message.content.toLowerCase().startsWith(PREFIX)) return;

  const [rawCommand] = message.content.slice(PREFIX.length).trim().split(/\s+/);
  const command = (rawCommand || "").toLowerCase();
  if (!["takimsil", "otopass", "confirm"].includes(command)) return;
  if (!isAdmin(message.member)) return replyAdminOnly(message);

  try {
    // fr!takimsil — emoji reaction olmayan mesajları kanaldaki tüm geçmişte bulur.
    if (command === "takimsil") {
      if (!message.channel.messages?.fetch) {
        return message.reply({ embeds: [errorEmbed("Bu kanalın mesaj geçmişi taranamıyor.")] });
      }
      const history = await fetchAllMessages(message.channel);
      const targets = [...history.values()].filter((m) =>
        m.id !== message.id && !m.pinned && !m.author.bot && m.reactions.cache.size === 0
      );

      if (!targets.length) {
        return message.reply({ embeds: [successEmbed("Bu kanalda emoji tepkisi olmayan silinebilir mesaj bulunamadı.")] });
      }

      const confirmId = `takimsil_yes_${message.id}`;
      const cancelId = `takimsil_no_${message.id}`;
      const prompt = await message.reply({
        embeds: [new EmbedBuilder().setColor(0xD99B28).setTitle("Mesaj silme onayı")
          .setDescription(`Kanal geçmişi tarandı.\n**${targets.length}** mesajda hiç emoji tepkisi bulunamadı.\n\nEmoji tepkisi olan ve sabitlenmiş mesajlar korunacak. Yalnızca bu kanaldaki mesajlar etkilenecek.`)],
        components: [makeConfirmRow(confirmId, `Sil (${targets.length})`, cancelId)],
      });

      const collector = prompt.createMessageComponentCollector({ time: 60_000 });
      collector.on("collect", async (interaction) => {
        if (interaction.user.id !== message.author.id) {
          return interaction.reply({ content: "Bu onay yalnızca komutu kullanan yöneticiye aittir.", ephemeral: true });
        }
        if (interaction.customId === cancelId) {
          await interaction.update({ embeds: [successEmbed("İşlem iptal edildi. Mesaj silinmedi.")], components: [] });
          return collector.stop("cancelled");
        }
        await interaction.deferUpdate();
        let deleted = 0;
        let skipped = 0;
        for (const oldMessage of targets) {
          try {
            const fresh = await message.channel.messages.fetch(oldMessage.id).catch(() => null);
            if (!fresh || fresh.pinned || fresh.author.bot || fresh.reactions.cache.size > 0) {
              skipped++;
              continue;
            }
            await fresh.delete();
            deleted++;
          } catch (error) {
            skipped++;
            console.warn(`Mesaj silinemedi (${oldMessage.id}):`, error.message);
          }
        }
        await prompt.edit({ embeds: [successEmbed(`${deleted} mesaj silindi. ${skipped} mesaj atlandı veya silinemedi.`)], components: [] });
        collector.stop("completed");
      });
      collector.on("end", async (_collected, reason) => {
        if (reason === "time") {
          await prompt.edit({ embeds: [errorEmbed("Onay süresi doldu. Hiçbir mesaj silinmedi.")], components: [] }).catch(() => {});
        }
      });
      return;
    }

    // fr!otopass @Rol — bu kanalda geçmişte mesaj yazmış tüm mevcut üyelere rol verir.
    if (command === "otopass") {
      const role = message.mentions.roles.first();
      if (!role) return message.reply({ embeds: [errorEmbed("Kullanım: `fr!otopass @Rol`")] });
      if (role.id === message.guild.id || !role.editable) {
        return message.reply({ embeds: [errorEmbed("Bot bu rolü veremiyor. Botun rolünü hedef rolün üstüne taşı ve yönetilebilir bir rol seç.")] });
      }

      const status = await message.reply({ embeds: [new EmbedBuilder().setColor(0x3478C8).setDescription("Kanalın mesaj geçmişi taranıyor. Bu işlem kanalın büyüklüğüne göre biraz sürebilir...")] });
      const history = await fetchAllMessages(message.channel);
      const authorIds = new Set();
      for (const oldMessage of history.values()) {
        if (!oldMessage.author.bot) authorIds.add(oldMessage.author.id);
      }
      authorIds.delete(client.user.id);

      const guildMembers = await message.guild.members.fetch();
      const candidates = [...authorIds]
        .map((id) => guildMembers.get(id))
        .filter((member) => member && !member.user.bot && !member.roles.cache.has(role.id));

      if (!candidates.length) {
        return status.edit({ embeds: [successEmbed("Bu kanalda mesaj yazmış ve seçilen role henüz sahip olmayan üye bulunamadı.")] });
      }

      const confirmId = `otopass_yes_${message.id}`;
      const cancelId = `otopass_no_${message.id}`;
      await status.edit({
        embeds: [new EmbedBuilder().setColor(0xD99B28).setTitle("Toplu rol verme onayı")
          .setDescription(`Kanal geçmişinde **${authorIds.size}** farklı insan kullanıcı bulundu.\nSeçilen rol: ${role}\nRol verilecek mevcut üye: **${candidates.length}**\n\nOnaylarsan bu kanalda en az bir mesaj yazmış olan üyelere rol verilecek. Botlar ve rolden ayrılmış üyeler atlanır.`)],
        components: [makeConfirmRow(confirmId, `Rolü ver (${candidates.length})`, cancelId)],
      });

      const collector = status.createMessageComponentCollector({ time: 60_000 });
      collector.on("collect", async (interaction) => {
        if (interaction.user.id !== message.author.id) {
          return interaction.reply({ content: "Bu onay yalnızca komutu kullanan yöneticiye aittir.", ephemeral: true });
        }
        if (interaction.customId === cancelId) {
          await interaction.update({ embeds: [successEmbed("İşlem iptal edildi. Kimseye rol verilmedi.")], components: [] });
          return collector.stop("cancelled");
        }
        await interaction.deferUpdate();
        let given = 0;
        let failed = 0;
        for (const member of candidates) {
          try {
            const currentMember = await message.guild.members.fetch(member.id).catch(() => null);
            if (!currentMember || currentMember.roles.cache.has(role.id)) continue;
            await currentMember.roles.add(role, `fr!otopass — ${message.author.tag}`);
            given++;
          } catch (error) {
            failed++;
            console.warn(`Rol verilemedi (${member.id}):`, error.message);
          }
        }
        await status.edit({ embeds: [successEmbed(`Rol verilen üye: ${given}. Başarısız işlem: ${failed}.`)], components: [] });
        collector.stop("completed");
      });
      collector.on("end", async (_collected, reason) => {
        if (reason === "time") {
          await status.edit({ embeds: [errorEmbed("Onay süresi doldu. Hiçbir üyeye rol verilmedi.")], components: [] }).catch(() => {});
        }
      });
      return;
    }

    // fr!confirm — önce süreyi, sonra işlem görecek rolü sorar.
    if (command === "confirm") {
      const askMinutes = await message.reply({
        embeds: [new EmbedBuilder().setColor(0x3478C8).setTitle("Onay süresi")
          .setDescription("Onay için kaç dakika verilsin?\n\n**1 ile 10080 arasında** bir sayı yaz (en fazla 7 gün).")],
      });

      const onlyInvoker = (m) => m.author.id === message.author.id && !m.author.bot;
      let minutesMessage;
      try {
        const collected = await message.channel.awaitMessages({
          filter: onlyInvoker, max: 1, time: 120_000, errors: ["time"],
        });
        minutesMessage = collected.first();
      } catch {
        return message.channel.send({ embeds: [errorEmbed("Süre girilmedi. `fr!confirm` işlemi iptal edildi.")] });
      }

      const minutes = Number(minutesMessage.content.trim());
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 10080) {
        return message.channel.send({ embeds: [errorEmbed("Geçersiz süre. 1–10080 arasında tam dakika gir. İşlem iptal edildi.")] });
      }

      await message.channel.send({
        embeds: [new EmbedBuilder().setColor(0x3478C8).setTitle("Rol seçimi")
          .setDescription(`Süre: **${minutes} dakika**\n\nŞimdi kaldırılacak rolü etiketle. Örnek: **@Üye**`)],
      });

      let roleMessage;
      try {
        const collected = await message.channel.awaitMessages({
          filter: onlyInvoker, max: 1, time: 120_000, errors: ["time"],
        });
        roleMessage = collected.first();
      } catch {
        return message.channel.send({ embeds: [errorEmbed("Rol seçilmedi. `fr!confirm` işlemi iptal edildi.")] });
      }

      const role = roleMessage.mentions.roles.first();
      if (!role) {
        return message.channel.send({ embeds: [errorEmbed("Mesajında geçerli bir rol etiketlemedin. İşlem iptal edildi.")] });
      }
      if (role.id === message.guild.id || !role.editable) {
        return message.channel.send({ embeds: [errorEmbed("Bot bu rolü yönetemiyor. Botun rolünü hedef rolün üstüne taşı.")] });
      }

      const key = `${message.guild.id}_${role.id}`;
      if (activeConfirmations[key]?.status === "active" || activeConfirmations[key]?.status === "awaiting_admin") {
        return message.channel.send({ embeds: [errorEmbed("Bu rol için zaten devam eden bir onay süreci var.")] });
      }

      await message.guild.members.fetch();
      const targetMemberIds = [...role.members.keys()];
      if (targetMemberIds.length === 0) {
        return message.channel.send({ embeds: [errorEmbed("Seçilen role sahip üye bulunamadı. Onay süreci başlatılmadı.")] });
      }

      const deadline = Date.now() + minutes * 60 * 1000;
      const record = {
        guildId: message.guild.id,
        channelId: message.channel.id,
        roleId: role.id,
        startedBy: message.author.id,
        deadline,
        durationMinutes: minutes,
        targetMemberIds,
        status: "active",
        confirmed: [],
      };
      activeConfirmations[key] = record;
      saveConfirmations();

      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`confirm_${key}`).setLabel("Onaylıyorum").setStyle(ButtonStyle.Success),
      );
      const panel = await message.channel.send({
        embeds: [new EmbedBuilder().setColor(0x3478C8).setTitle("Üye Onay Sistemi")
          .setDescription(`**${role.name}** rolüne sahip **${targetMemberIds.length}** üyenin aşağıdaki butona basması gerekiyor.\n\nSüre: **${minutes} dakika**\nSüre dolunca onay vermeyen üyeler listelenecek. Rol kaldırılmadan önce yönetici onayı istenecek.`)
          .setFooter({ text: "Yalnızca süreç başladığında bu role sahip olan üyeler onay verebilir." })],
        components: [row],
      });
      record.panelMessageId = panel.id;
      saveConfirmations();
      scheduleConfirmationEnd(key, record);
      return message.channel.send({ embeds: [successEmbed(`Onay süreci başlatıldı. Bitiş: <t:${Math.floor(deadline / 1000)}:F>`)] });
    }
  } catch (error) {
    console.error(error);
    await message.reply({ embeds: [errorEmbed("Komut çalıştırılırken hata oluştu. Bot konsolunu kontrol et.")] }).catch(() => {});
  }
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isButton() || !interaction.guild) return;
  try {
    if (interaction.customId.startsWith("confirm_")) {
      const key = interaction.customId.slice("confirm_".length);
      const record = activeConfirmations[key];
      if (!record || record.status !== "active") {
        return interaction.reply({ content: "Bu onay süreci artık aktif değil.", ephemeral: true });
      }
      const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
      if (!member || !member.roles.cache.has(record.roleId) || !(record.targetMemberIds || []).includes(member.id)) {
        return interaction.reply({ content: "Bu onay yalnızca ilgili role sahip üyeler içindir.", ephemeral: true });
      }
      if (record.confirmed.includes(interaction.user.id)) {
        return interaction.reply({ content: "Onayın zaten kaydedilmiş.", ephemeral: true });
      }
      record.confirmed.push(interaction.user.id);
      saveConfirmations();
      return interaction.reply({ content: "✅ Onayın kaydedildi.", ephemeral: true });
    }

    if (interaction.customId.startsWith("remove_") || interaction.customId.startsWith("keep_")) {
      if (!isAdmin(interaction.member)) {
        return interaction.reply({ content: "Bu işlem yalnızca sunucu yöneticilerine açıktır.", ephemeral: true });
      }
      const remove = interaction.customId.startsWith("remove_");
      const key = interaction.customId.slice(remove ? "remove_".length : "keep_".length);
      const record = activeConfirmations[key];
      if (!record || record.status !== "awaiting_admin") {
        return interaction.reply({ content: "Bu işlem artık beklemede değil.", ephemeral: true });
      }
      await interaction.deferUpdate();
      if (remove) {
        let removed = 0;
        let failed = 0;
        const role = await interaction.guild.roles.fetch(record.roleId).catch(() => null);
        if (!role || !role.editable) {
          return interaction.followUp({ content: "Bot hedef rolü yönetemiyor. Rol hiyerarşisini kontrol et.", ephemeral: true });
        }
        for (const memberId of record.nonConfirmers || []) {
          try {
            const member = await interaction.guild.members.fetch(memberId).catch(() => null);
            if (member?.roles.cache.has(role.id)) {
              await member.roles.remove(role, "Onay süresinde onay verilmedi; yönetici onayıyla rol kaldırıldı.");
              removed++;
            }
          } catch (error) {
            failed++;
            console.warn(`Rol kaldırılamadı (${memberId}):`, error.message);
          }
        }
        record.status = "completed_removed";
        saveConfirmations();
        await interaction.message.edit({ embeds: [successEmbed(`İşlem tamamlandı. Rolü kaldırılan üye: ${removed}. Başarısız işlem: ${failed}.`)], components: [] });
      } else {
        record.status = "completed_kept";
        saveConfirmations();
        await interaction.message.edit({ embeds: [successEmbed("İşlem bitirildi. Hiçbir üyeden rol kaldırılmadı.")], components: [] });
      }
    }
  } catch (error) {
    console.error("Buton işlemi hatası:", error);
    if (interaction.deferred || interaction.replied) {
      await interaction.followUp({ content: "İşlem sırasında hata oluştu.", ephemeral: true }).catch(() => {});
    } else {
      await interaction.reply({ content: "İşlem sırasında hata oluştu.", ephemeral: true }).catch(() => {});
    }
  }
});

function scheduleConfirmationEnd(key, record) {
  const delay = Math.max(0, record.deadline - Date.now());
  if (delay > MAX_TIMEOUT) {
    setTimeout(() => scheduleConfirmationEnd(key, record), MAX_TIMEOUT);
    return;
  }
  setTimeout(() => finishConfirmation(key), delay);
}

async function finishConfirmation(key) {
  const current = activeConfirmations[key];
  if (!current || current.status !== "active") return;
  const guild = await client.guilds.fetch(current.guildId).catch(() => null);
  const channel = guild ? await guild.channels.fetch(current.channelId).catch(() => null) : null;
  if (!guild || !channel || !channel.isTextBased()) return;

  const role = await guild.roles.fetch(current.roleId).catch(() => null);
  if (!role) {
    current.status = "role_missing";
    saveConfirmations();
    return;
  }
  await guild.members.fetch();
  const nonConfirmers = role.members.filter((member) =>
    (current.targetMemberIds || [...role.members.keys()]).includes(member.id) &&
    !current.confirmed.includes(member.id)
  );
  current.status = "awaiting_admin";
  current.nonConfirmers = [...nonConfirmers.keys()];
  saveConfirmations();

  const preview = nonConfirmers.map((member) => `${member.user.tag} (${member.id})`).slice(0, 40);
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`remove_${key}`).setLabel(`Rolü kaldır (${nonConfirmers.size})`).setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(`keep_${key}`).setLabel("Rolü koru / bitir").setStyle(ButtonStyle.Secondary),
  );
  await channel.send({
    embeds: [new EmbedBuilder().setColor(0xD99B28).setTitle("Onay süresi doldu")
      .setDescription(`Onay vermeyen üye sayısı: **${nonConfirmers.size}**\n${preview.length ? preview.join("\n") : "Onay vermeyen üye yok."}\n\n${nonConfirmers.size > 40 ? `İlk 40 üye gösteriliyor; toplam ${nonConfirmers.size} üye.` : ""}\n\nRol kaldırma işlemi için yönetici onayı gerekir.`)],
    components: [row],
  });
}

client.login(TOKEN);
