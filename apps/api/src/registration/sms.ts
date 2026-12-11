import { randomBytes } from 'node:crypto';

export interface RegistrationSmsSender {
  send(message: { mobile: string; code: string; signal: AbortSignal }): Promise<void>;
}

export interface RegistrationDelivery {
  sender: RegistrationSmsSender;
  // Use an independent, secret 256-bit key shared by the registration API instances.
  otpKey: Uint8Array;
}
export class RegistrationSmsConfigurationError extends Error {}

export function registrationDeliveryFromEnvironment(
  env: NodeJS.ProcessEnv,
  host: string,
  log: (message: string) => void = console.info,
): RegistrationDelivery | undefined {
  if (env.NODE_ENV === 'production') {
    throw new RegistrationSmsConfigurationError('Production startup requires a configured SMS sender.');
  }
  if (env.DEV_FAKE_SMS === undefined) return undefined;
  if (env.DEV_FAKE_SMS !== '1' || env.NODE_ENV !== 'development' || (host !== '127.0.0.1' && host !== '::1')) {
    throw new RegistrationSmsConfigurationError('DEV_FAKE_SMS requires value 1, NODE_ENV=development, and a loopback bind.');
  }
  return {
    otpKey: randomBytes(32),
    sender: {
      async send({ code, signal }) {
        signal.throwIfAborted();
        if (env.NODE_ENV !== 'development' || env.DEV_FAKE_SMS !== '1') {
          throw new RegistrationSmsConfigurationError('Development SMS delivery is disabled.');
        }
        log(`[DEV SMS] OTP: ${code}`);
      },
    },
  };
}
