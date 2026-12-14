import { Injectable } from "@nestjs/common";
import { getAddress } from "ethers";
import { TxResult } from "../../libs/blockchain";
import { BaseDocument, DatabaseService, Repository } from "../../libs/database";
import { StablecoinService } from "../token/stablecoin.service";

export type ComplianceAction = "FREEZE" | "UNFREEZE" | "WIPE" | "PAUSE" | "UNPAUSE" | "ENFORCE_RESERVE" | "RELEASE_RESERVE";

export interface ComplianceRecord extends BaseDocument {
  action: ComplianceAction;
  walletAddress?: string;
  reason: string;
  txHash: string;
  actor: string;
  createdAt: string;
}

@Injectable()
export class ComplianceService {
  private readonly records: Repository<ComplianceRecord>;

  constructor(
    db: DatabaseService,
    private readonly stablecoin: StablecoinService
  ) {
    this.records = db.repository<ComplianceRecord>("compliance_actions");
  }

  list(): Promise<ComplianceRecord[]> {
    return this.records.find({}, { sort: { createdAt: -1 }, limit: 200 });
  }

  async execute(action: ComplianceAction, actor: string, reason: string, walletAddress?: string) {
    const target = walletAddress ? getAddress(walletAddress) : undefined;
    let tx: TxResult;
    switch (action) {
      case "FREEZE":
        tx = await this.stablecoin.freeze(target!);
        break;
      case "UNFREEZE":
        tx = await this.stablecoin.unfreeze(target!);
        break;
      case "WIPE":
        tx = await this.stablecoin.wipe(target!);
        break;
      case "PAUSE":
        tx = await this.stablecoin.pause();
        break;
      case "UNPAUSE":
        tx = await this.stablecoin.unpause();
        break;
      case "ENFORCE_RESERVE":
        tx = await this.stablecoin.setReserveEnforcement(true);
        break;
      case "RELEASE_RESERVE":
        tx = await this.stablecoin.setReserveEnforcement(false);
        break;
    }
    return this.records.insertOne({
      _id: crypto.randomUUID(),
      action,
      walletAddress: target,
      reason,
      txHash: tx.txHash,
      actor,
      createdAt: new Date().toISOString(),
    });
  }
}
