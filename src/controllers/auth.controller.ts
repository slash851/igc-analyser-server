import { Request, Response } from "express";
import { AuthService } from "../services/auth.service";
import { UserRepository } from "../repositories/user.repository";
import { HttpError } from "../utils/http-error";
import { toPublicUser } from "../utils/public-user";

const auth = new AuthService();
const users = new UserRepository();

export class AuthController {

  async register(req: Request, res: Response) {

    const { name, email, password } = req.body;

    const result = await auth.register(
      name,
      email,
      password
    );

    res.status(201).json(result);

  }

  async login(req: Request, res: Response) {

    const { email, password } = req.body;

    const result = await auth.login(
      email,
      password
    );

    res.json(result);

  }

  async profile(req: Request, res: Response) {

    const user = await users.findById(req.userId!);

    if (!user) throw new HttpError(404, "User not found");
    res.json(toPublicUser(user));

  }

}
