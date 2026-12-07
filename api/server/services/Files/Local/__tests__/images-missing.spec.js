jest.mock('~/models', () => ({ updateUser: jest.fn(), updateFile: jest.fn() }));
jest.mock('../../images/resize', () => ({ resizeImageBuffer: jest.fn() }));
const fs = require('fs');
const os = require('os');
const path = require('path');
const { encodeImage } = require('../images');
describe('local attachment read errors', () => {
  let dir;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'highlander-images-')); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });
  it('encodes an available attachment', async () => {
    const file = path.join(dir, 'present.png');
    fs.writeFileSync(file, Buffer.from('test'));
    await expect(encodeImage(file)).resolves.toBe(Buffer.from('test').toString('base64'));
  });
  it('reports an unavailable attachment in Spanish without exposing the path', async () => {
    const file = path.join(dir, 'missing.png');
    await expect(encodeImage(file)).rejects.toMatchObject({ code: 'ENOENT', message: 'Una imagen de esta conversación ya no está disponible. Vuelve a adjuntarla en un chat nuevo.' });
  });
});
