import { z } from 'zod';

// Must run before any module evaluates z.object(...) schemas so Zod v4 never probes
// new Function(...) under strict CSP (`script-src 'self'`).
z.config({ jitless: true });
