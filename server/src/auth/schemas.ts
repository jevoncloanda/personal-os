import { Type } from 'typebox';
import { newPasswordMinimum, newPasswordPattern, passwordMaximum } from './credentials.js';
import { refreshPattern, uuidPattern } from './tokens.js';

const email = Type.String({ minLength: 3, maxLength: 254 });
const deviceName = Type.String({
  minLength: 1,
  maxLength: 80,
  pattern: '^(?=.*\\S)[^\\x00-\\x1F\\x7F]+$',
});
const id = Type.String({ pattern: uuidPattern });
const date = Type.String({ format: 'date-time' });

export const loginBody = Type.Object({
  email,
  password: Type.String({ minLength: 1, maxLength: passwordMaximum }),
  deviceName,
}, { additionalProperties: false });

export const registerBody = Type.Object({
  ...loginBody.properties,
  password: Type.String({
    minLength: newPasswordMinimum,
    maxLength: passwordMaximum,
    pattern: newPasswordPattern,
  }),
}, { additionalProperties: false });

export const refreshBody = Type.Object({
  refreshToken: Type.String({ pattern: refreshPattern }),
}, { additionalProperties: false });

export const capabilitiesResponse = Type.Object({
  environment: Type.Enum(['development', 'production']),
  registrationAllowed: Type.Boolean(),
  calendarSubscriptions: Type.Optional(Type.Literal(true)),
});

export const tokenResponse = Type.Object({
  accessToken: Type.String(),
  refreshToken: Type.String(),
  expiresIn: Type.Integer(),
  deviceId: id,
});

export const userResponse = Type.Object({
  id,
  email,
  status: Type.Literal('active'),
  createdAt: date,
});

export const deviceParams = Type.Object({ deviceId: id });

export const deviceListResponse = Type.Array(Type.Object({
  id,
  deviceName,
  createdAt: date,
  lastUsedAt: date,
  expiresAt: date,
  current: Type.Boolean(),
}));
