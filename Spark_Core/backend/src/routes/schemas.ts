/** JSON Schema pieces the routes share. */
export const uuid = { type: "string", format: "uuid" } as const;
export const nullableUuid = { type: ["string", "null"], format: "uuid" } as const;
export const nullableDate = { type: ["string", "null"], format: "date" } as const;
export const nullableString = { type: ["string", "null"] } as const;
export const count = { type: "integer", minimum: 0 } as const;

/** Path parameters that are all resource ids. */
export const idsIn = (...names: string[]) => ({
  type: "object",
  required: names,
  properties: Object.fromEntries(names.map((name) => [name, uuid])),
  additionalProperties: false,
});

export const noQuery = { type: "object", properties: {}, additionalProperties: false, maxProperties: 0 } as const;
