import bcrypt from "bcrypt";
import { UserRepository } from "../repositories/user.repository";
import { generateToken } from "../utils/jwt";
import { HttpError } from "../utils/http-error";
import { toPublicUser } from "../utils/public-user";

const users = new UserRepository();

export class AuthService {

  async register(name: string, email: string, password: string) {

    const existing = await users.findByEmail(email);

    if (existing) {
      throw new HttpError(409, "Email already exists");
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const user = await users.create({
      name,
      email,
      passwordHash
    });

    return {
      user: toPublicUser(user),
      token: generateToken(user.id)
    };
  }

  async login(email: string, password: string) {

    const user = await users.findByEmail(email);

    if (!user) {
      throw new HttpError(401, "Invalid credentials");
    }

    const ok = await bcrypt.compare(password, user.passwordHash);

    if (!ok) {
      throw new HttpError(401, "Invalid credentials");
    }

    return {
      user: toPublicUser(user),
      token: generateToken(user.id)
    };
  }

}
