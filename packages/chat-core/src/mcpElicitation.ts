/**
 * Platform-neutral MCP elicitation data model, schema helpers, validation,
 * content builder, HTTPS URL safety checks, and default English labels.
 *
 * Hosts own pending recovery, AGUI event parsing, API submission, toasts,
 * localization, and opening external URLs.
 */

export type McpElicitationMode = "form" | "url";

export type McpElicitationAction = "accept" | "decline" | "cancel";

/** Pure display request consumed by `McpElicitationCard` across React, Vue and RN. */
export interface McpElicitationRequest {
  id: string;
  mode: McpElicitationMode;
  message?: string | null;
  serverCode?: string | null;
  serverName?: string | null;
  toolName?: string | null;
  requestedSchema?: Record<string, unknown> | null;
  url?: string | null;
  origin?: string | null;
  expiresAt?: number | null;
}

export type McpElicitationFieldType =
  | "string"
  | "number"
  | "integer"
  | "boolean"
  | "enum";

export interface McpElicitationField {
  name: string;
  title: string;
  description: string | null;
  type: McpElicitationFieldType;
  required: boolean;
  enumValues?: unknown[];
  enumNames?: string[];
  defaultValue?: unknown;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  pattern?: string;
  format?: string;
}

export interface McpElicitationFieldSpec {
  fields: McpElicitationField[];
  unsupported: string[];
}

export type McpElicitationFieldError =
  | "required"
  | "number"
  | "integer"
  | "minLength"
  | "maxLength"
  | "minimum"
  | "maximum"
  | "pattern"
  | "format"
  | "enum";

export interface McpElicitationLabels {
  ariaLabel: string;
  title: string;
  source: (server: string) => string;
  tool: (toolName: string) => string;
  targetOrigin: string;
  originUnavailable: string;
  invalidUrl: string;
  openUrl: string;
  openingUrl: string;
  popupBlocked: string;
  booleanHint: string;
  selectPlaceholder: string;
  noFields: string;
  unsupported: (fields: string[]) => string;
  cancel: string;
  decline: string;
  confirm: string;
  complete: string;
  submitting: string;
  submitFailed: string;
  fieldError: (
    field: McpElicitationField,
    code: McpElicitationFieldError,
  ) => string;
}

function defaultFieldError(
  field: McpElicitationField,
  code: McpElicitationFieldError,
): string {
  switch (code) {
    case "required":
      return "This field is required.";
    case "number":
      return "Enter a number.";
    case "integer":
      return "Enter a whole number.";
    case "minLength":
      return `Must be at least ${field.minLength ?? 0} characters.`;
    case "maxLength":
      return `Must be at most ${field.maxLength ?? 0} characters.`;
    case "minimum":
      return `Must be at least ${field.minimum ?? 0}.`;
    case "maximum":
      return `Must be at most ${field.maximum ?? 0}.`;
    case "pattern":
      return "The value does not match the required format.";
    case "format":
      if (field.format === "email") return "Enter a valid email address.";
      if (field.format === "uri") return "Enter a valid URL.";
      if (field.format === "date") return "Enter a valid date (YYYY-MM-DD).";
      if (field.format === "date-time") return "Enter a valid date and time.";
      return "The value does not match the required format.";
    case "enum":
      return "Select a valid option.";
    default:
      return "Invalid value.";
  }
}

export const defaultMcpElicitationLabels: McpElicitationLabels = {
  ariaLabel: "Approve MCP operation",
  title: "Approve MCP operation",
  source: (server) => `From MCP server ${server}`,
  tool: (toolName) => `Tool: ${toolName}`,
  targetOrigin: "Target origin",
  originUnavailable: "No valid HTTPS origin",
  invalidUrl: "This URL is not a valid HTTPS address and cannot be confirmed.",
  openUrl: "Open in browser",
  openingUrl: "Opening...",
  popupBlocked:
    "The authorization page could not be opened. Allow popups and try again.",
  booleanHint: "Toggle to confirm",
  selectPlaceholder: "Select an option",
  noFields:
    "This confirmation has no additional fields. Confirm to continue or decline the operation.",
  unsupported: (fields) =>
    `Some fields are not supported by this form and are left to the MCP server: ${fields.join(", ")}`,
  cancel: "Cancel",
  decline: "Decline",
  confirm: "Confirm and submit",
  complete: "I have completed it",
  submitting: "Submitting...",
  submitFailed: "The MCP response could not be sent.",
  fieldError: defaultFieldError,
};

export function resolveMcpElicitationLabels(
  overrides?: Partial<McpElicitationLabels>,
): McpElicitationLabels {
  if (!overrides) return defaultMcpElicitationLabels;
  return { ...defaultMcpElicitationLabels, ...overrides };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

const PRIMITIVE_SCHEMA_TYPES = new Set([
  "string",
  "number",
  "integer",
  "boolean",
]);

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:[Zz]|([+-])(\d{2}):(\d{2}))$/;

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

function isValidStringFormat(format: string, text: string): boolean {
  switch (format) {
    case "email":
      return EMAIL_PATTERN.test(text);
    case "uri":
      try {
        new URL(text);
        return true;
      } catch {
        return false;
      }
    case "date": {
      const match = DATE_PATTERN.exec(text);
      if (!match) return false;
      return isValidCalendarDate(
        Number(match[1]),
        Number(match[2]),
        Number(match[3]),
      );
    }
    case "date-time": {
      const match = DATE_TIME_PATTERN.exec(text);
      if (!match) return false;
      const year = Number(match[1]);
      const month = Number(match[2]);
      const day = Number(match[3]);
      const hour = Number(match[4]);
      const minute = Number(match[5]);
      const second = Number(match[6]);
      if (
        !isValidCalendarDate(year, month, day) ||
        hour > 23 ||
        minute > 59 ||
        second > 60
      ) {
        return false;
      }
      if (match[7]) {
        const offsetHour = Number(match[8]);
        const offsetMinute = Number(match[9]);
        if (offsetHour > 23 || offsetMinute > 59) return false;
      }
      return Number.isFinite(Date.parse(text));
    }
    default:
      return true;
  }
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

function nonNegativeFiniteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : undefined;
}

/** Only credential-free HTTPS URLs are openable for URL-mode elicitations. */
export function safeMcpElicitationUrl(raw: string | null | undefined): URL | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function safeMcpElicitationOrigin(
  raw: string | null | undefined,
): string | null {
  return safeMcpElicitationUrl(raw)?.origin ?? null;
}

/**
 * MCP elicitation only permits a flat object of string/number/integer/boolean
 * (optionally enum) fields. Unknown or nested shapes are reported, never
 * silently coerced into a submission.
 */
export function readMcpElicitationSchema(
  schema: Record<string, unknown> | null | undefined,
): McpElicitationFieldSpec {
  const fields: McpElicitationField[] = [];
  const unsupported: string[] = [];
  const properties = asRecord(schema?.properties);
  if (!properties) return { fields, unsupported };
  const required = new Set(
    Array.isArray(schema?.required)
      ? schema.required.filter((key): key is string => typeof key === "string")
      : [],
  );
  for (const [name, definition] of Object.entries(properties)) {
    const field = asRecord(definition);
    if (!field) {
      unsupported.push(name);
      continue;
    }
    const rawTypes = Array.isArray(field.type)
      ? field.type.filter((entry): entry is string => typeof entry === "string")
      : typeof field.type === "string"
        ? [field.type]
        : [];
    const types = rawTypes.filter((entry) => entry !== "null");
    if (
      types.length > 0 &&
      !types.some((entry) => PRIMITIVE_SCHEMA_TYPES.has(entry))
    ) {
      unsupported.push(name);
      continue;
    }
    if (Array.isArray(field.enum) && field.enum.length === 0) {
      unsupported.push(name);
      continue;
    }
    const enumValues = Array.isArray(field.enum) ? field.enum : undefined;
    const enumNames =
      Array.isArray(field.enumNames) &&
      field.enumNames.every((entry) => typeof entry === "string")
        ? (field.enumNames as string[])
        : undefined;
    let type: McpElicitationFieldType | null = null;
    if (enumValues && enumValues.length > 0) {
      type = "enum";
    } else if (types.includes("string")) {
      type = "string";
    } else if (types.includes("integer")) {
      type = "integer";
    } else if (types.includes("number")) {
      type = "number";
    } else if (types.includes("boolean")) {
      type = "boolean";
    }
    if (!type) {
      unsupported.push(name);
      continue;
    }
    fields.push({
      name,
      title:
        typeof field.title === "string" && field.title.trim()
          ? field.title
          : name,
      description:
        typeof field.description === "string" && field.description.trim()
          ? field.description
          : null,
      type,
      required: required.has(name),
      enumValues,
      enumNames,
      defaultValue: field.default,
      minLength: nonNegativeFiniteNumber(field.minLength),
      maxLength: nonNegativeFiniteNumber(field.maxLength),
      minimum: finiteNumber(field.minimum),
      maximum: finiteNumber(field.maximum),
      pattern: typeof field.pattern === "string" ? field.pattern : undefined,
      format: typeof field.format === "string" ? field.format : undefined,
    });
  }
  return { fields, unsupported };
}

function isMatchingDefault(field: McpElicitationField, candidate: unknown): boolean {
  switch (field.type) {
    case "enum":
      return Boolean(
        field.enumValues?.some((opt) => Object.is(opt, candidate)),
      );
    case "boolean":
      return typeof candidate === "boolean";
    case "string":
      return typeof candidate === "string";
    case "number":
      return typeof candidate === "number" && Number.isFinite(candidate);
    case "integer":
      return typeof candidate === "number" && Number.isInteger(candidate);
    default:
      return false;
  }
}

/** Initial form value from schema defaults; unknown or mismatched defaults stay untouched. */
export function createMcpElicitationInitialValue(
  spec: McpElicitationFieldSpec,
): Record<string, unknown> {
  const value: Record<string, unknown> = {};
  for (const field of spec.fields) {
    if (
      field.defaultValue !== undefined &&
      isMatchingDefault(field, field.defaultValue)
    ) {
      value[field.name] = field.defaultValue;
    } else if (field.type === "boolean" && field.required) {
      value[field.name] = false;
    }
  }
  return value;
}

export function validateMcpElicitationValue(
  spec: McpElicitationFieldSpec,
  value: Record<string, unknown>,
): Record<string, McpElicitationFieldError> {
  const errors: Record<string, McpElicitationFieldError> = {};
  for (const field of spec.fields) {
    const current = value[field.name];
    if (field.type === "boolean") {
      if (field.required && current === undefined) {
        errors[field.name] = "required";
      }
      continue;
    }
    if (field.type === "enum") {
      const allowsEmptyString = Boolean(
        field.enumValues?.some((opt) => Object.is(opt, "")),
      );
      if (
        current === undefined ||
        current === null ||
        (current === "" && !allowsEmptyString)
      ) {
        if (field.required) errors[field.name] = "required";
        continue;
      }
      if (!field.enumValues?.some((opt) => Object.is(opt, current))) {
        errors[field.name] = "enum";
      }
      continue;
    }
    if (field.type === "string") {
      if (current === undefined || current === null || current === "") {
        if (field.required) errors[field.name] = "required";
        continue;
      }
      const text = String(current);
      if (field.minLength !== undefined && text.length < field.minLength) {
        errors[field.name] = "minLength";
      } else if (field.maxLength !== undefined && text.length > field.maxLength) {
        errors[field.name] = "maxLength";
      } else if (field.pattern) {
        let patternMatched = true;
        try {
          patternMatched = new RegExp(field.pattern).test(text);
        } catch {
          // An invalid server-side pattern cannot be enforced; the backend still validates.
        }
        if (!patternMatched) {
          errors[field.name] = "pattern";
        } else if (field.format && !isValidStringFormat(field.format, text)) {
          errors[field.name] = "format";
        }
      } else if (field.format && !isValidStringFormat(field.format, text)) {
        errors[field.name] = "format";
      }
      continue;
    }
    if (
      current === undefined ||
      current === null ||
      (typeof current === "string" && current.trim() === "")
    ) {
      if (field.required) errors[field.name] = "required";
      continue;
    }
    const numeric =
      typeof current === "number"
        ? current
        : typeof current === "string"
          ? Number(current.trim())
          : Number.NaN;
    if (!Number.isFinite(numeric)) {
      errors[field.name] = "number";
    } else if (field.type === "integer" && !Number.isInteger(numeric)) {
      errors[field.name] = "integer";
    } else if (field.minimum !== undefined && numeric < field.minimum) {
      errors[field.name] = "minimum";
    } else if (field.maximum !== undefined && numeric > field.maximum) {
      errors[field.name] = "maximum";
    }
  }
  return errors;
}

/** Assembles the typed `content` payload submitted for form-mode acceptance. */
export function buildMcpElicitationContent(
  fields: readonly McpElicitationField[],
  value: Record<string, unknown>,
): Record<string, unknown> {
  const content: Record<string, unknown> = {};
  for (const field of fields) {
    const raw = value[field.name];
    if (field.type === "boolean") {
      if (raw !== undefined) content[field.name] = raw === true;
      continue;
    }
    if (field.type === "enum") {
      if (raw === undefined || raw === null) continue;
      if (
        raw === "" &&
        !field.enumValues?.some((opt) => Object.is(opt, ""))
      ) {
        continue;
      }
      content[field.name] = raw;
      continue;
    }
    if (field.type === "number" || field.type === "integer") {
      if (raw === undefined || raw === null) continue;
      if (typeof raw === "string" && raw.trim() === "") continue;
      const numeric =
        typeof raw === "number"
          ? raw
          : typeof raw === "string"
            ? Number(raw.trim())
            : Number.NaN;
      if (!Number.isFinite(numeric)) continue;
      content[field.name] = numeric;
      continue;
    }
    if (raw === undefined || raw === null || raw === "") continue;
    content[field.name] = raw;
  }
  return content;
}

/** Human-readable label for an enum option, preferring `enumNames` when present. */
export function mcpElicitationEnumOptionLabel(
  field: McpElicitationField,
  option: unknown,
  index: number,
): string {
  const custom = field.enumNames?.[index];
  if (typeof custom === "string" && custom.trim()) return custom;
  return typeof option === "string"
    ? option
    : (JSON.stringify(option) ?? String(option));
}
