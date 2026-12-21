import { z } from 'zod';

type ZodWithClone = z.ZodTypeAny & {
  def?: {
    type?: string;
    shape?: Record<string, z.ZodTypeAny>;
    innerType?: z.ZodTypeAny;
    element?: z.ZodTypeAny;
    keyType?: z.ZodTypeAny;
    valueType?: z.ZodTypeAny;
    in?: z.ZodTypeAny;
    out?: z.ZodTypeAny;
    options?: readonly z.ZodTypeAny[];
    items?: readonly z.ZodTypeAny[];
    rest?: z.ZodTypeAny | null;
    left?: z.ZodTypeAny;
    right?: z.ZodTypeAny;
    catchall?: z.ZodTypeAny;
  };
  shape?: Record<string, z.ZodTypeAny>;
  strip?: () => z.ZodObject<Record<string, z.ZodTypeAny>>;
  clone?: (nextDef: Record<string, unknown>) => z.ZodTypeAny;
};

/**
 * Creates a non-strict (unknown-key-stripping) clone of a Zod schema tree for parsing
 * API/WebSocket responses on older clients without mutating the original strict schema
 * (which continues to strictly reject unknown fields on API write/request inputs).
 */
export function stripStrictForResponse<T extends z.ZodTypeAny>(schema: T): T {
  const zodSchema = schema as unknown as ZodWithClone;
  const def = zodSchema?.def;
  if (!zodSchema || !def || typeof zodSchema.clone !== 'function') {
    return schema;
  }

  switch (def.type) {
    case 'object': {
      const sourceShape = zodSchema.shape ?? def.shape ?? {};
      const nextShape: Record<string, z.ZodTypeAny> = {};
      for (const [key, fieldSchema] of Object.entries(sourceShape)) {
        nextShape[key] = stripStrictForResponse(fieldSchema);
      }
      const base =
        typeof zodSchema.strip === 'function' ? zodSchema.strip() : z.object(nextShape);
      const baseWithClone = base as unknown as ZodWithClone;
      if (typeof baseWithClone.clone === 'function' && baseWithClone.def) {
        return baseWithClone.clone({
          ...baseWithClone.def,
          shape: nextShape,
          catchall: undefined,
        }) as unknown as T;
      }
      return base as unknown as T;
    }
    case 'default':
    case 'prefault':
    case 'optional':
    case 'nullable':
    case 'readonly':
      return zodSchema.clone({
        ...def,
        innerType: def.innerType ? stripStrictForResponse(def.innerType) : def.innerType,
      }) as T;
    case 'intersection':
      return zodSchema.clone({
        ...def,
        left: def.left ? stripStrictForResponse(def.left) : def.left,
        right: def.right ? stripStrictForResponse(def.right) : def.right,
      }) as T;
    case 'array':
      return zodSchema.clone({
        ...def,
        element: def.element ? stripStrictForResponse(def.element) : def.element,
      }) as T;
    case 'record':
      return zodSchema.clone({
        ...def,
        keyType: def.keyType ? stripStrictForResponse(def.keyType) : def.keyType,
        valueType: def.valueType ? stripStrictForResponse(def.valueType) : def.valueType,
      }) as T;
    case 'pipe':
      return zodSchema.clone({
        ...def,
        in: def.in ? stripStrictForResponse(def.in) : def.in,
        out: def.out ? stripStrictForResponse(def.out) : def.out,
      }) as T;
    case 'union':
      return zodSchema.clone({
        ...def,
        options: Array.isArray(def.options)
          ? def.options.map((opt) => stripStrictForResponse(opt))
          : def.options,
      }) as T;
    case 'tuple':
      return zodSchema.clone({
        ...def,
        items: Array.isArray(def.items)
          ? def.items.map((item) => stripStrictForResponse(item))
          : def.items,
        ...(def.rest ? { rest: stripStrictForResponse(def.rest) } : {}),
      }) as T;
    default:
      return schema;
  }
}
