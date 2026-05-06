const fs = require('fs');

// Generate a minimal 48x48 PNG icon (blue circle with white "A")
// Using a minimal PNG format
function createIcon() {
    const width = 48;
    const height = 48;
    
    // Raw pixel data (RGBA)
    const pixels = Buffer.alloc(width * height * 4);
    
    const centerX = 24, centerY = 24, radius = 22;
    
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const idx = (y * width + x) * 4;
            const dx = x - centerX, dy = y - centerY;
            const dist = Math.sqrt(dx * dx + dy * dy);
            
            if (dist <= radius) {
                // Blue gradient circle
                const r = Math.floor(26 + (22 - 26) * (dist / radius));
                const g = Math.floor(26 + (33 - 26) * (dist / radius));
                const b = Math.floor(46 + (62 - 46) * (dist / radius));
                pixels[idx] = r;
                pixels[idx + 1] = g;
                pixels[idx + 2] = b;
                pixels[idx + 3] = 255;
                
                // White "A" letter (simple approximation)
                const nx = (x - centerX) / radius; // -1 to 1
                const ny = (y - centerY) / radius; // -1 to 1
                
                // Draw "A" shape
                if (ny > -0.6 && ny < 0.8) {
                    const progress = (ny + 0.6) / 1.4;
                    const halfWidth = 0.1 + progress * 0.35;
                    
                    // Left leg of A
                    const leftLeg = -0.4 - progress * 0.15;
                    const leftEdge = leftLeg - 0.08 + progress * 0.08;
                    
                    // Right leg of A  
                    const rightLeg = 0.4 + progress * 0.15;
                    const rightEdge = rightLeg + 0.08 - progress * 0.08;
                    
                    if ((nx >= leftEdge && nx <= leftLeg + 0.08) ||
                        (nx >= rightLeg - 0.08 && nx <= rightEdge)) {
                        pixels[idx] = 255;
                        pixels[idx + 1] = 255;
                        pixels[idx + 2] = 255;
                    }
                    
                    // Crossbar of A
                    if (ny > 0.1 && ny < 0.35) {
                        const barLeft = leftEdge + 0.05;
                        const barRight = rightEdge - 0.05;
                        if (nx >= barLeft && nx <= barRight) {
                            pixels[idx] = 255;
                            pixels[idx + 1] = 255;
                            pixels[idx + 2] = 255;
                        }
                    }
                }
            } else {
                // Transparent
                pixels[idx + 3] = 0;
            }
        }
    }
    
    return encodePNG(width, height, pixels);
}

function encodePNG(width, height, pixels) {
    const zlib = require('zlib');
    
    // PNG signature
    const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    
    // IHDR chunk
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8;  // bit depth
    ihdr[9] = 6;  // color type (RGBA)
    ihdr[10] = 0; // compression
    ihdr[11] = 0; // filter
    ihdr[12] = 0; // interlace
    const ihdrChunk = makeChunk('IHDR', ihdr);
    
    // IDAT chunk - raw pixel data with filter bytes
    const rawData = Buffer.alloc(height * (1 + width * 4));
    for (let y = 0; y < height; y++) {
        rawData[y * (1 + width * 4)] = 0; // filter: None
        pixels.copy(rawData, y * (1 + width * 4) + 1, y * width * 4, (y + 1) * width * 4);
    }
    const compressed = zlib.deflateSync(rawData);
    const idatChunk = makeChunk('IDAT', compressed);
    
    // IEND chunk
    const iendChunk = makeChunk('IEND', Buffer.alloc(0));
    
    return Buffer.concat([signature, ihdrChunk, idatChunk, iendChunk]);
}

function makeChunk(type, data) {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const typeBuffer = Buffer.from(type, 'ascii');
    const crcData = Buffer.concat([typeBuffer, data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(crcData));
    return Buffer.concat([length, typeBuffer, data, crc]);
}

function crc32(buf) {
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < buf.length; i++) {
        crc = crc32Table[(crc ^ buf[i]) & 0xFF] ^ (crc >>> 8);
    }
    return (crc ^ 0xFFFFFFFF) >>> 0;
}

const crc32Table = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    crc32Table[i] = c;
}

// Generate and save
const icon = createIcon();
fs.writeFileSync(process.argv[2] || 'icon.png', icon);
console.log('Icon created:', icon.length, 'bytes');
