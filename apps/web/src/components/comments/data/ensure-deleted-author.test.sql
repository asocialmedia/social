INSERT INTO users (id, username, "displayName", banned, "accountDeletionAcceptedAt", "updatedAt")
      VALUES ('sys-deleted', '~deleted', 'Deleted user', true, now(), now()) ON CONFLICT (id) DO NOTHING
