-- Silent message & deleted message history log channel (no commands exposed)

ALTER TABLE "GuildConfig"
  ADD COLUMN "messageLogChannelId" TEXT;
