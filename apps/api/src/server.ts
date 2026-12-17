import Fastify from "fastify";
import cors from "@fastify/cors";
import jwt from "@fastify/jwt";
import multipart from "@fastify/multipart";
import { ApplicationError } from "@yaren/shared-kernel";
import { createDatabase, migrate } from "@yaren/database";
import { readEnv, type Env } from "./env.js";
import { registerAuth, seedSuperAdmin } from "./modules/auth.js";
import { seedDummyOrg } from "./modules/seed-dummy.js";
import { registerUsers } from "./modules/users.js";
import { registerHotels } from "./modules/hotels.js";
import { registerHospitals } from "./modules/hospitals.js";
import { registerLabs } from "./modules/labs.js";
import { registerClinics } from "./modules/clinics.js";
import { registerPatients } from "./modules/patients.js";
import { registerAppointments } from "./modules/appointments.js";
import { registerVisitRecord } from "./modules/visit-record.js";
import { registerBilling } from "./modules/billing.js";
import { registerBillingLists } from "./modules/billing-lists.js";
import { registerDocuments } from "./modules/documents.js";
import { registerTriage } from "./modules/triage.js";
import { registerTourism } from "./modules/tourism.js";
import { registerDashboard } from "./modules/dashboard.js";
import { registerStatistics } from "./modules/statistics.js";
import { registerRoles } from "./modules/roles.js";
import { registerSettings } from "./modules/settings.js";
import { registerServices } from "./modules/services.js";
import { registerMedications } from "./modules/medications.js";
import { registerEncounters } from "./modules/encounters.js";
import { registerInvestigations } from "./modules/investigations.js";
import { registerNurseCare } from "./modules/nurse-care.js";
import { registerIcd11 } from "./modules/icd11.js";
import { registerNotifications } from "./modules/notifications.js";
import { startActivityLog } from "./modules/activity.js";
import { startExchangeRateSync } from "./modules/exchange-rate-sync.js";
import { configureFileSigning, ensureUploadDirs, maxVisitDocumentBytes } from "./uploads.js";
import { registerFileDownloads } from "./modules/files.js";

export async function buildServer() {
  const env = readEnv();
  const { pool } = createDatabase(env.DATABASE_URL);
  await migrate(pool);
  await seedSuperAdmin(pool, env);
  await seedDummyOrg(pool);
  await ensureUploadDirs();
  startExchangeRateSync(pool);

  const app = Fastify({ logger: true });
  await app.register(cors, { origin: true });
  await app.register(jwt, { secret: env.JWT_SECRET });
  await app.register(multipart, { limits: { fileSize: maxVisitDocumentBytes, files: 1 } });
  configureFileSigning(env.JWT_SECRET);
  registerFileDownloads(app);
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ApplicationError) {
      return reply.status(error.status).send({ error: error.code, message: error.message });
    }
    const uploadError = error as { code?: string; statusCode?: number };
    if (uploadError.code === "FST_REQ_FILE_TOO_LARGE" || uploadError.statusCode === 413) {
      return reply.status(413).send({ error: "document_too_large", message: "File must be 10 MB or smaller" });
    }
    app.log.error(error);
    return reply.status(500).send({ error: "internal_error", message: "Unexpected server error" });
  });

  app.get("/api/health", async () => ({ ok: true }));
  registerAuth(app, pool);
  registerUsers(app, pool);
  registerHotels(app, pool);
  registerHospitals(app, pool);
  registerLabs(app, pool);
  registerClinics(app, pool);
  registerPatients(app, pool);
  registerAppointments(app, pool);
  registerVisitRecord(app, pool);
  registerBilling(app, pool);
  registerBillingLists(app, pool);
  registerDocuments(app, pool);
  registerTriage(app, pool);
  registerTourism(app);
  registerDashboard(app, pool);
  registerStatistics(app, pool);
  registerRoles(app, pool);
  registerSettings(app, pool);
  registerServices(app, pool);
  registerMedications(app, pool);
  registerEncounters(app, pool);
  registerInvestigations(app, pool);
  registerNurseCare(app, pool);
  registerIcd11(app);
  registerNotifications(app, pool);
  startActivityLog(app, pool);

  return { app, env, pool };
}

export type ServerEnv = Env;
