'use strict';

const fs = require('fs');
const crypto = require('crypto');

const BLOCK_SIZE = 4 * 1024 * 1024;

/**
 * Compute Electron ASAR SHA256 file and 4MB-block integrity metadata.
 * @param {Buffer} buf
 */
function computeIntegrity(buf) {
  const hash = crypto.createHash('sha256').update(buf).digest('hex');
  const blocks = [];
  if (buf.length === 0) {
    blocks.push(crypto.createHash('sha256').update(Buffer.alloc(0)).digest('hex'));
  } else {
    for (let i = 0; i < buf.length; i += BLOCK_SIZE) {
      blocks.push(crypto.createHash('sha256').update(buf.subarray(i, i + BLOCK_SIZE)).digest('hex'));
    }
  }
  return {
    algorithm: 'SHA256',
    hash,
    blockSize: BLOCK_SIZE,
    blocks,
  };
}

/**
 * Parse an ASAR archive header and locate payload start offset.
 * @param {string} archivePath
 */
function parseAsarArchive(archivePath) {
  const data = fs.readFileSync(archivePath);
  if (data.length < 16 || data.readUInt32LE(0) !== 4) {
    throw new Error('Invalid ASAR header');
  }
  const headerSize = data.readUInt32LE(4);
  const headerSize2 = data.readUInt32LE(8);
  const jsonSize = data.readUInt32LE(12);
  if (
    headerSize < 8 ||
    headerSize2 !== headerSize - 4 ||
    jsonSize > headerSize2 - 4 ||
    8 + headerSize > data.length
  ) {
    throw new Error('Truncated or corrupted ASAR header');
  }
  const payloadStart = 8 + headerSize;
  const header = JSON.parse(data.subarray(16, 16 + jsonSize).toString('utf8'));
  return { data, payloadStart, header };
}

function walkAsarEntries(node, prefix, inheritedUnpacked, data, payloadStart, onFile) {
  if (!node.files || typeof node.files !== 'object') {
    throw new Error('Invalid ASAR directory node');
  }
  for (const [name, entry] of Object.entries(node.files)) {
    if (!name || name === '.' || name === '..' || /[\\/]/.test(name)) {
      throw new Error(`Unsafe ASAR entry name: ${name}`);
    }
    const relative = prefix ? `${prefix}/${name}` : name;
    const unpacked = Boolean(inheritedUnpacked || entry.unpacked);
    if (entry.files) {
      walkAsarEntries(entry, relative, unpacked, data, payloadStart, onFile);
      continue;
    }
    if (entry.link !== undefined) {
      onFile({ relative, entry, unpacked, isLink: true, body: null });
      continue;
    }
    if (!Number.isSafeInteger(entry.size) || entry.size < 0) {
      throw new Error(`Invalid ASAR file size for ${relative}`);
    }
    let body = null;
    if (!unpacked) {
      const offset = Number(entry.offset);
      if (
        !/^\d+$/.test(String(entry.offset)) ||
        !Number.isSafeInteger(offset) ||
        offset + entry.size > data.length - payloadStart
      ) {
        throw new Error(`Invalid ASAR file offset for ${relative}`);
      }
      body = data.subarray(payloadStart + offset, payloadStart + offset + entry.size);
    }
    onFile({ relative, entry, unpacked, isLink: false, body });
  }
}

function readAsarLayout(archivePath) {
  const { data, payloadStart, header } = parseAsarArchive(archivePath);
  const files = new Map();
  walkAsarEntries(header, '', false, data, payloadStart, ({ relative, entry, unpacked, isLink, body }) => {
    if (isLink) {
      files.set(relative, { link: entry.link, unpacked });
    } else {
      files.set(relative, { size: entry.size, unpacked, body });
    }
  });
  return { files };
}

/**
 * Rebuild an ASAR archive applying text transformers to selected files.
 * @param {string} sourceAsarPath
 * @param {string} destAsarPath
 * @param {Map<string, (src: string) => string>} modifierMap
 */
function patchAsarArchive(sourceAsarPath, destAsarPath, modifierMap) {
  const { data, payloadStart, header } = parseAsarArchive(sourceAsarPath);
  const bodyChunks = [];
  let currentOffset = 0;
  const modifiedFiles = new Map();

  walkAsarEntries(header, '', false, data, payloadStart, ({ relative, entry, unpacked, isLink, body }) => {
    if (isLink || unpacked) return;
    let fileBuf = body;
    if (modifierMap.has(relative)) {
      const origText = fileBuf.toString('utf8');
      const newText = modifierMap.get(relative)(origText);
      fileBuf = Buffer.from(newText, 'utf8');
      entry.size = fileBuf.length;
      entry.integrity = computeIntegrity(fileBuf);
      modifiedFiles.set(relative, fileBuf);
    }
    entry.offset = String(currentOffset);
    bodyChunks.push(fileBuf);
    currentOffset += fileBuf.length;
  });

  const newJsonBuf = Buffer.from(JSON.stringify(header), 'utf8');
  const newJsonSize = newJsonBuf.length;
  const alignedJsonSize = Math.ceil(newJsonSize / 4) * 4;
  const newHeaderSize2 = 4 + alignedJsonSize;
  const newHeaderSize = 4 + newHeaderSize2;

  const headerPre = Buffer.alloc(16 + alignedJsonSize);
  headerPre.writeUInt32LE(4, 0);
  headerPre.writeUInt32LE(newHeaderSize, 4);
  headerPre.writeUInt32LE(newHeaderSize2, 8);
  headerPre.writeUInt32LE(newJsonSize, 12);
  newJsonBuf.copy(headerPre, 16);

  fs.writeFileSync(destAsarPath, Buffer.concat([headerPre, ...bodyChunks]));
  return modifiedFiles;
}

/**
 * Validate that only expected files changed and none were truncated or dropped.
 * @param {string} sourcePath
 * @param {string} candidatePath
 * @param {Set<string>} allowedPaths
 */
function validateAsarCandidate(sourcePath, candidatePath, allowedPaths) {
  const before = readAsarLayout(sourcePath);
  const after = readAsarLayout(candidatePath);
  if (before.files.size !== after.files.size) {
    throw new Error('ASAR file count changed unexpectedly');
  }
  for (const [name, original] of before.files) {
    const candidate = after.files.get(name);
    if (!candidate || original.unpacked !== candidate.unpacked || original.link !== candidate.link) {
      throw new Error(`ASAR entry layout changed: ${name}`);
    }
    if (original.link !== undefined || original.unpacked) continue;
    if (candidate.body.length !== candidate.size || original.body.length !== original.size) {
      throw new Error(`ASAR file truncated: ${name}`);
    }
    if (!allowedPaths.has(name) && !original.body.equals(candidate.body)) {
      throw new Error(`Unexpected file modification: ${name}`);
    }
  }
}

module.exports = {
  readAsarLayout,
  patchAsarArchive,
  validateAsarCandidate,
};
