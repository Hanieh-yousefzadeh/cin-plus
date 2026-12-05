export interface RegistrationSmsSender {
  send(message: { mobile: string; code: string; signal: AbortSignal }): Promise<void>;
}

export interface RegistrationDelivery {
  sender: RegistrationSmsSender;
  // Use an independent, secret 256-bit key shared by the registration API instances.
  otpKey: Uint8Array;
}
