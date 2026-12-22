// Schematy Zod wejścia API – ten sam schemat waliduje formularz i backend.
import { z } from "zod";
import { ROLES } from "./roles";
import { TERRITORY_CATEGORIES } from "./domain";

const trimmed = (min: number, max: number) => z.string().trim().min(min).max(max);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional();

export const uuid = z.uuid();

/** Polityka haseł (S17): min. 12 znaków, dowolne znaki, bez najpopularniejszych haseł. */
const COMMON_PASSWORDS = new Set([
  "123456789012",
  "qwertyuiopas",
  "password1234",
  "haslohaslo12",
  "rootrootroot",
  "zaq12wsxcde3",
  "1qaz2wsx3edc",
]);
export const passwordSchema = z
  .string()
  .min(12, "Hasło musi mieć co najmniej 12 znaków")
  .max(128, "Hasło może mieć najwyżej 128 znaków")
  .refine((p) => !COMMON_PASSWORDS.has(p.toLowerCase()), "To hasło jest zbyt popularne")
  .refine((p) => new Set(p).size >= 5, "Hasło jest zbyt proste");

export const loginSchema = z.strictObject({
  login: trimmed(3, 64),
  password: z.string().min(1).max(128),
});

export const changePasswordSchema = z
  .strictObject({
    currentPassword: z.string().min(1).max(128),
    newPassword: passwordSchema,
    confirmNewPassword: z.string(),
  })
  .refine((d) => d.newPassword === d.confirmNewPassword, {
    message: "Hasła nie są takie same",
    path: ["confirmNewPassword"],
  });

export const loginNameSchema = z
  .string()
  .trim()
  .min(3)
  .max(64)
  .regex(/^[A-Za-z0-9._-]+$/, "Login może zawierać litery, cyfry oraz . _ -");

const phoneSchema = z
  .string()
  .trim()
  .max(32)
  .regex(/^[0-9 +()-]*$/, "Nieprawidłowy numer telefonu")
  .transform((v) => (v === "" ? null : v))
  .nullable()
  .optional();

export const userCreateSchema = z.strictObject({
  displayName: trimmed(1, 120),
  login: loginNameSchema,
  role: z.enum(ROLES),
  phone: phoneSchema,
  groupId: uuid.nullable().optional(),
  notes: optionalText(500),
});

export const userUpdateSchema = z.strictObject({
  version: z.int().positive(),
  displayName: trimmed(1, 120).optional(),
  role: z.enum(ROLES).optional(),
  phone: phoneSchema,
  groupId: uuid.nullable().optional(),
  notes: optionalText(500),
  isActive: z.boolean().optional(),
});

export const territoryCreateSchema = z.strictObject({
  number: z
    .string()
    .trim()
    .min(1)
    .max(16)
    .regex(/^[0-9A-Za-z/-]+$/, "Numer może zawierać litery, cyfry, / i -"),
  category: z.enum(TERRITORY_CATEGORIES),
  localities: z.array(trimmed(1, 120)).min(1, "Podaj co najmniej jedną miejscowość").max(30),
  description: optionalText(2000),
  todoNote: optionalText(2000),
  mapUrl: optionalText(2000),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
});

export const territoryUpdateSchema = territoryCreateSchema
  .omit({ number: true })
  .partial()
  .extend({ version: z.int().positive(), number: territoryCreateSchema.shape.number.optional() });

export const dnvEntrySchema = z.strictObject({
  address: trimmed(1, 200),
  note: optionalText(500),
});

export const assignSchema = z.strictObject({
  userId: uuid,
});

export const transferSchema = z.strictObject({
  toUserId: uuid,
});

export const correctDatesSchema = z.strictObject({
  version: z.int().positive().optional(),
  assignedAt: z.iso.datetime({ offset: true }).optional(),
  returnedAt: z.iso.datetime({ offset: true }).optional(),
});

export const revertSchema = z.strictObject({
  reason: trimmed(3, 500),
});

export const congregationCreateSchema = z.strictObject({
  name: trimmed(2, 120),
  overdueAfterDays: z.int().min(1).max(3650),
  maxReadyPreview: z.int().min(1).max(10000).nullable().optional(),
  nearbyRadiusKm: z.number().min(0.1).max(100).optional(),
});

export const congregationUpdateSchema = congregationCreateSchema.partial().extend({
  version: z.int().positive(),
});

export const groupSchema = z.strictObject({
  number: z.int().min(1).max(999),
  name: optionalText(120),
});

export const groupsImportSchema = z.strictObject({
  rawText: z.string().max(100_000),
});

export const listQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  number: z.string().trim().max(16).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});

export const eventsQuerySchema = z.object({
  type: z.string().max(64).optional(),
  entityType: z.string().max(32).optional(),
  entityId: uuid.optional(),
  territoryId: uuid.optional(),
  userId: uuid.optional(),
  actorId: uuid.optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  security: z.enum(["true", "false"]).optional(),
  beforeId: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export type LoginInput = z.infer<typeof loginSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
export type UserCreateInput = z.infer<typeof userCreateSchema>;
export type UserUpdateInput = z.infer<typeof userUpdateSchema>;
export type TerritoryCreateInput = z.infer<typeof territoryCreateSchema>;
export type TerritoryUpdateInput = z.infer<typeof territoryUpdateSchema>;
export type DnvEntryInput = z.infer<typeof dnvEntrySchema>;
export type CongregationCreateInput = z.infer<typeof congregationCreateSchema>;
export type CongregationUpdateInput = z.infer<typeof congregationUpdateSchema>;
export type GroupInput = z.infer<typeof groupSchema>;
