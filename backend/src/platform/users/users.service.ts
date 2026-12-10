import { ConflictException, Injectable, NotFoundException, OnModuleInit, UnauthorizedException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import * as bcrypt from "bcryptjs";
import { BaseDocument, DatabaseService, DuplicateKeyError, Repository } from "../../libs/database";
import { PlatformConfig } from "../platform.config";

export type Role = "FIRM_ADMIN" | "INVESTOR";
export type KycStatus = "PENDING" | "VERIFIED";

export interface PlatformUser extends BaseDocument {
  username: string;
  passwordHash: string;
  role: Role;
  fullName: string;
  country: string;
  walletIndex?: number;
  walletAddress?: string;
  bankClientId?: number;
  bankAccountId?: number;
  kycStatus: KycStatus;
  createdAt: string;
  verifiedAt?: string;
}

export type PublicUser = Omit<PlatformUser, "passwordHash" | "walletIndex">;

export function toPublicUser(user: PlatformUser): PublicUser {
  const { passwordHash: _hash, walletIndex: _index, ...rest } = user;
  return rest;
}

@Injectable()
export class UsersService implements OnModuleInit {
  readonly users: Repository<PlatformUser>;
  private readonly counters: Repository<BaseDocument & { seq: number }>;

  constructor(
    db: DatabaseService,
    private readonly jwt: JwtService,
    private readonly config: PlatformConfig
  ) {
    this.users = db.repository<PlatformUser>("users");
    this.counters = db.repository("counters");
  }

  async onModuleInit(): Promise<void> {
    await this.users.createIndex({ username: 1 }, { unique: true });
  }

  async create(user: Omit<PlatformUser, "_id" | "passwordHash" | "createdAt"> & { password: string }): Promise<PlatformUser> {
    const { password, ...rest } = user;
    try {
      return await this.users.insertOne({
        ...rest,
        _id: crypto.randomUUID(),
        passwordHash: await bcrypt.hash(password, 10),
        createdAt: new Date().toISOString(),
      });
    } catch (error) {
      if (error instanceof DuplicateKeyError) throw new ConflictException(`Username ${user.username} is taken`);
      throw error;
    }
  }

  async assertUsernameFree(username: string): Promise<void> {
    if (await this.users.findOne({ username })) throw new ConflictException(`Username ${username} is taken`);
  }

  async nextWalletIndex(): Promise<number> {
    const counter = await this.counters.findOneAndUpdate({ _id: "walletIndex" }, { $inc: { seq: 1 } }, { upsert: true });
    return this.config.investorKeyOffset + counter!.seq;
  }

  async byId(id: string): Promise<PlatformUser> {
    const user = await this.users.findOne({ _id: id });
    if (!user) throw new NotFoundException(`User ${id} not found`);
    return user;
  }

  findByUsername(username: string): Promise<PlatformUser | null> {
    return this.users.findOne({ username });
  }

  async update(id: string, changes: Partial<PlatformUser>): Promise<PlatformUser> {
    const updated = await this.users.findOneAndUpdate({ _id: id }, { $set: changes });
    if (!updated) throw new NotFoundException(`User ${id} not found`);
    return updated;
  }

  investors(): Promise<PlatformUser[]> {
    return this.users.find({ role: "INVESTOR" }, { sort: { createdAt: 1 } });
  }

  async login(username: string, password: string) {
    const user = await this.findByUsername(username);
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      throw new UnauthorizedException("Invalid username or password");
    }
    return this.issueToken(user);
  }

  async issueToken(user: PlatformUser) {
    const token = await this.jwt.signAsync({ sub: user._id, username: user.username, role: user.role });
    return { token, user: toPublicUser(user) };
  }
}
