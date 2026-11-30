import yauzl from 'yauzl';
// No extraction to disk. Validate actual expanded bytes, not just ZIP directory claims.
export async function validateArchive(data: Buffer) {
  await new Promise<void>((resolve, reject) =>
    yauzl.fromBuffer(
      data,
      { lazyEntries: true, validateEntrySizes: true, strictFileNames: true },
      (error, zip) => {
        if (error || !zip) {
          reject(new Error('INVALID_WORKBOOK'));
          return;
        }
        let total = 0,
          count = 0;
        const names = new Set<string>();
        let failed = false;
        const fail = () => {
          if (failed) return;
          failed = true;
          zip.close();
          reject(new Error('INVALID_WORKBOOK'));
        };
        zip.on('error', fail);
        zip.on('end', () => {
          if (!failed) resolve();
        });
        zip.on('entry', (entry: yauzl.Entry) => {
          if (
            ++count > 80 ||
            entry.uncompressedSize > 8 * 1024 * 1024 ||
            entry.generalPurposeBitFlag & 1 ||
            names.has(entry.fileName)
          ) {
            fail();
            return;
          }
          names.add(entry.fileName);
          if (entry.fileName.endsWith('/')) {
            zip.readEntry();
            return;
          }
          if (
            !/^(\[Content_Types\]\.xml|_rels\/\.rels|docProps\/[\w.-]+\.xml|xl\/(?:[\w.-]+\/)*[\w.-]+\.(?:xml|rels))$/.test(
              entry.fileName,
            ) ||
            /externalLinks|drawings|media|embeddings|vba|activeX/i.test(entry.fileName)
          ) {
            fail();
            return;
          }
          zip.openReadStream(entry, (e, stream) => {
            if (e || !stream) {
              fail();
              return;
            }
            const chunks: Buffer[] = [];
            stream.on('error', fail);
            stream.on('data', (chunk: Buffer) => {
              total += chunk.length;
              if (total > 12 * 1024 * 1024) {
                stream.destroy();
                fail();
              } else chunks.push(chunk);
            });
            stream.on('end', () => {
              if (failed) return;
              const xml = Buffer.concat(chunks).toString('utf8');
              if (/<!DOCTYPE|<!ENTITY|TargetMode\s*=\s*["']External["']/i.test(xml)) {
                fail();
                return;
              }
              zip.readEntry();
            });
          });
        });
        zip.readEntry();
      },
    ),
  );
}
