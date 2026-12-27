import './lib/zod-init';
import './lib/browser-polyfills';

import { bootstrapApplication } from '@/lib/bootstrap-runner';

void bootstrapApplication(() => import('./main'));
