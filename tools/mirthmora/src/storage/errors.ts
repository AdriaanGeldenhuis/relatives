export class ProfileConflictError extends Error {
  constructor(readonly expectedRevision: number, readonly actualRevision: number) {
    super('Your progress changed in another window. Reload the latest save and try again.');
    this.name = 'ProfileConflictError';
  }
}

export class PlayerActionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlayerActionError';
  }
}

export class UnsupportedSaveVersionError extends Error {
  constructor(readonly version: number) {
    super('This save was created by a newer version of MIRTHMORA. Open that version to keep playing.');
    this.name = 'UnsupportedSaveVersionError';
  }
}
