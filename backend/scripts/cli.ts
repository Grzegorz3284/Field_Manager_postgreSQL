// CLI: migrate | seed | create-superadmin <login> "<Imię Nazwisko>" | verify | cleanup
import { randomUUID } from "node:crypto";
import { loadConfig } from "../config/env";
import { createDatabase } from "../config/db";
import { migrate } from "../config/migrations";
import { users } from "../models/schema";
import { recordEvent } from "../utils/command";
import { systemContext } from "../utils/context";
import { generateTemporaryPassword, hashPassword } from "../utils/password";
import { userSnapshot } from "../services/eventAdapters";
import { verifyAssignments } from "../services/report";
import { seed } from "./seed";

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  const config = loadConfig();

  switch (cmd) {
    case "migrate":
      await migrate(config.migrationDatabaseUrl);
      return;

    case "seed": {
      const db = createDatabase(config.migrationDatabaseUrl);
      try {
        await seed(db.db, process.env.SEED_PASSWORD ?? "dev-haslo-12345");
      } finally {
        await db.close();
      }
      return;
    }

    // S9: zastępuje /api/setup z hasłem „rootroot”. Hasło tymczasowe wypisywane raz,
    // przy pierwszym logowaniu trzeba je zmienić.
    case "create-superadmin": {
      const [login, displayName] = args;
      if (!login || !displayName) {
        throw new Error('Użycie: create-superadmin <login> "<Imię Nazwisko>"');
      }
      const db = createDatabase(config.migrationDatabaseUrl);
      try {
        const password = generateTemporaryPassword();
        const passwordHash = await hashPassword(password);
        await db.db.transaction(async (tx) => {
          const [u] = await tx
            .insert(users)
            .values({ login, displayName, passwordHash, role: "SUPERADMIN", congregationId: null, mustChangePassword: true })
            .returning();
          await recordEvent(tx, systemContext("cli"), randomUUID(), {
            type: "USER_CREATED",
            entityType: "USER",
            entityId: u!.id,
            subjectUserId: u!.id,
            after: userSnapshot(u!),
          });
        });
        console.log(`Utworzono superadministratora „${login}”.`);
        console.log(`Hasło tymczasowe (wyświetlane tylko raz): ${password}`);
      } finally {
        await db.close();
      }
      return;
    }

    case "verify": {
      const db = createDatabase(config.databaseUrl);
      try {
        const issues = await verifyAssignments(db.db, args[0]);
        if (issues.length === 0) console.log("Spójność OK: przydziały zgodne z dziennikiem zdarzeń.");
        else {
          console.error(`Znaleziono ${issues.length} rozbieżności:`);
          console.table(issues.slice(0, 50));
          process.exitCode = 2;
        }
      } finally {
        await db.close();
      }
      return;
    }

    case "cleanup": {
      const db = createDatabase(config.databaseUrl);
      const { AuthService } = await import("../services/auth");
      try {
        await new AuthService(db.db, config).cleanup();
        console.log("Wyczyszczono wygasłe sesje i klucze idempotencji.");
      } finally {
        await db.close();
      }
      return;
    }

    case "openapi": {
      const { writeFileSync } = await import("node:fs");
      const { buildOpenApi } = await import("../utils/openapi");
      const out = args[0] ?? "../docs/openapi.json";
      writeFileSync(out, JSON.stringify(buildOpenApi(), null, 2));
      console.log(`Zapisano ${out}`);
      return;
    }

    default:
      console.log("Komendy: migrate | seed | create-superadmin <login> \"<nazwa>\" | verify [congregationId] | cleanup | openapi [plik]");
      process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
