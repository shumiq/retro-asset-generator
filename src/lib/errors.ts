export class RetroAssetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RetroAssetError";
  }
}
