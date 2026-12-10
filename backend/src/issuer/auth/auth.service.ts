import { Injectable, OnModuleInit, UnauthorizedException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import * as bcrypt from "bcryptjs";
import { BaseDocument, DatabaseService, Repository } from "../../libs/database";
import { IssuerConfig } from "../issuer.config";

export interface IssuerUser extends BaseDocument {
  username: string;
  passwordHash: string;
  role: "ISSUER_ADMIN";
  displayName: string;
}

@Injectable()
export class IssuerAuthService implements OnModuleInit {
  private readonly users: Repository<IssuerUser>;

  constructor(
    db: DatabaseService,
    private readonly jwt: JwtService,
    private readonly config: IssuerConfig
  ) {
    this.users = db.repository<IssuerUser>("users");
  }

  async onModuleInit(): Promise<void> {
    await this.users.createIndex({ username: 1 }, { unique: true });
    const existing = await this.users.findOne({ username: this.config.adminUsername });
    if (!existing) {
      await this.users.insertOne({
        _id: crypto.randomUUID(),
        username: this.config.adminUsername,
        passwordHash: await bcrypt.hash(this.config.adminPassword, 10),
        role: "ISSUER_ADMIN",
        displayName: "Stablecoin Treasury Officer",
      });
    }
  }

  async login(username: string, password: string) {
    const user = await this.users.findOne({ username });
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      throw new UnauthorizedException("Invalid username or password");
    }
    const token = await this.jwt.signAsync({ sub: user._id, username: user.username, role: user.role });
    return { token, user: { id: user._id, username: user.username, role: user.role, displayName: user.displayName } };
  }
}
