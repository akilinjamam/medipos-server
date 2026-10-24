import { RequestHandler } from 'express';
import bcrypt from 'bcryptjs';

export const generatePass: RequestHandler = (_req, _res, next) => {
  async function getHash() {
    const salt = await bcrypt.genSalt(10);
    const hash = await bcrypt.hash('lazz-5309', salt);
    console.log(hash);
  }
  getHash();
  next();
};
