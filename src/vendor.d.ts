declare module "qrcode-terminal" {
  const qr: { generate: (text: string, opts?: { small?: boolean }) => void };
  export default qr;
}
