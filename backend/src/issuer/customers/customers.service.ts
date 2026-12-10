import { Injectable, NotFoundException, OnModuleInit } from "@nestjs/common";
import { getAddress } from "ethers";
import { fromUnits } from "../../libs/common/money";
import { BaseDocument, DatabaseService, Repository } from "../../libs/database";
import { StablecoinService } from "../token/stablecoin.service";

export interface Customer extends BaseDocument {
  externalRef: string;
  name: string;
  walletAddress: string;
  bankClientId: number;
  bankAccountId: number;
  status: "ACTIVE" | "SUSPENDED";
  createdAt: string;
}

export interface RegisterCustomerInput {
  externalRef: string;
  name: string;
  walletAddress: string;
  bankClientId: number;
  bankAccountId: number;
}

@Injectable()
export class CustomersService implements OnModuleInit {
  private readonly customers: Repository<Customer>;

  constructor(
    db: DatabaseService,
    private readonly stablecoin: StablecoinService
  ) {
    this.customers = db.repository<Customer>("customers");
  }

  async onModuleInit(): Promise<void> {
    await this.customers.createIndex({ walletAddress: 1 }, { unique: true });
    await this.customers.createIndex({ externalRef: 1 }, { unique: true });
  }

  async register(input: RegisterCustomerInput): Promise<Customer> {
    const walletAddress = getAddress(input.walletAddress);
    const existing = await this.customers.findOne({ externalRef: input.externalRef });
    if (existing) {
      return (await this.customers.findOneAndUpdate(
        { _id: existing._id },
        { $set: { name: input.name, walletAddress, bankClientId: input.bankClientId, bankAccountId: input.bankAccountId } }
      ))!;
    }
    return this.customers.insertOne({
      _id: crypto.randomUUID(),
      externalRef: input.externalRef,
      name: input.name,
      walletAddress,
      bankClientId: input.bankClientId,
      bankAccountId: input.bankAccountId,
      status: "ACTIVE",
      createdAt: new Date().toISOString(),
    });
  }

  async byWallet(walletAddress: string): Promise<Customer> {
    const customer = await this.customers.findOne({ walletAddress: getAddress(walletAddress) });
    if (!customer) throw new NotFoundException(`No issuer customer is linked to wallet ${walletAddress}`);
    return customer;
  }

  async findByWallet(walletAddress: string): Promise<Customer | null> {
    return this.customers.findOne({ walletAddress: getAddress(walletAddress) });
  }

  async list() {
    const customers = await this.customers.find({}, { sort: { createdAt: 1 } });
    return Promise.all(
      customers.map(async (customer) => {
        const [balance, frozen] = await Promise.all([
          this.stablecoin.balanceOf(customer.walletAddress),
          this.stablecoin.isFrozen(customer.walletAddress),
        ]);
        return { ...customer, tokenBalance: fromUnits(balance, this.stablecoin.decimals), frozen };
      })
    );
  }

  count(): Promise<number> {
    return this.customers.countDocuments();
  }
}
