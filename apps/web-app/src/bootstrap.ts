import { z } from 'zod';

// Configure Zod before evaluating the application modules that parse schemas at import time.
z.config({ jitless: true });
void import('./main');
