import { randomUUID } from 'node:crypto';

// Quotes and line breaks would end the header early
const escapeName = (name) => name.replaceAll('"', '%22').replaceAll('\r', '%0D').replaceAll('\n', '%0A');

/**
 * Describes a form with one file, without keeping the file in memory.
 * @param file { field, name, size, open }, where open returns the chunks of the file
 * @returns { headers, body }, where body starts the file again on every call
 */
export function multipartForm(fields, file) {
  const boundary = `----synology-to-immich-${randomUUID()}`;
  const part = (name, content) => `--${boundary}\r\nContent-Disposition: form-data; name="${name}"${content}`;
  const start = Buffer.from([
    // The fields come first, because the server reads them before it accepts the file
    ...Object.entries(fields).map(([name, value]) => part(name, `\r\n\r\n${value}\r\n`)),
    part(file.field, `; filename="${escapeName(file.name)}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
  ].join(''));
  const end = Buffer.from(`\r\n--${boundary}--\r\n`);

  return {
    headers: {
      'Content-Type': `multipart/form-data; boundary=${boundary}`,
      'Content-Length': start.length + file.size + end.length,
    },
    async *body() {
      yield start;
      yield* file.open();
      yield end;
    },
  };
}
