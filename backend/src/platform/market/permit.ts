import { Contract, HDNodeWallet, Signature } from "ethers";

const PERMIT_TYPES = {
  Permit: [
    { name: "owner", type: "address" },
    { name: "spender", type: "address" },
    { name: "value", type: "uint256" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
};

const VALID_FOR_SECONDS = 1200;

export type PermitArguments = [deadline: number, v: number, r: string, s: string];

export interface PermitRequest {
  token: Contract;
  tokenName: string;
  tokenAddress: string;
  chainId: number;
  spender: string;
  value: bigint;
}

export async function signPermit(signer: HDNodeWallet, request: PermitRequest): Promise<PermitArguments> {
  const [nonce, block] = await Promise.all([
    request.token.nonces(signer.address) as Promise<bigint>,
    signer.provider!.getBlock("latest"),
  ]);
  const deadline = block!.timestamp + VALID_FOR_SECONDS;
  const domain = {
    name: request.tokenName,
    version: "1",
    chainId: request.chainId,
    verifyingContract: request.tokenAddress,
  };
  const message = { owner: signer.address, spender: request.spender, value: request.value, nonce, deadline };
  const { v, r, s } = Signature.from(await signer.signTypedData(domain, PERMIT_TYPES, message));
  return [deadline, v, r, s];
}
