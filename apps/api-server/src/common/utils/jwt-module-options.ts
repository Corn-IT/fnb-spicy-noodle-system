import { ConfigService } from '@nestjs/config';
import { JwtModule, JsonWebTokenError, type JwtModuleAsyncOptions, type JwtSignOptions } from '@nestjs/jwt';
import type { EnvConfig } from '../../config/env.config';
import { deriveTokenKey, STAFF_ACCESS_AUDIENCE, STAFF_REFRESH_AUDIENCE } from '../security/token-keys';

export function configuredJwtModule(): ReturnType<typeof JwtModule.registerAsync> {
  const options: JwtModuleAsyncOptions = {
    inject: [ConfigService],
    useFactory: (config: ConfigService<EnvConfig, true>) => {
      const issuer = config.get('tokenIssuer');
      const root = config.get('jwtSecret');
      const accessKey = deriveTokenKey(root, issuer, STAFF_ACCESS_AUDIENCE);
      const refreshKey = deriveTokenKey(root, issuer, STAFF_REFRESH_AUDIENCE);
      return {
        secretOrKeyProvider: (_operation, _value, options) => {
          if (options?.audience === STAFF_ACCESS_AUDIENCE) return accessKey;
          if (options?.audience === STAFF_REFRESH_AUDIENCE) return refreshKey;
          throw new JsonWebTokenError('Unsupported JWT audience');
        },
        signOptions: {
          issuer, algorithm: 'HS256',
          expiresIn: config.get('jwtExpiresIn') as JwtSignOptions['expiresIn'],
        },
        verifyOptions: { issuer, algorithms: ['HS256'] },
      };
    },
  };
  return JwtModule.registerAsync(options);
}
