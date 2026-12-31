import { Inject, InjectableFactory } from '@travetto/di';

import type { ComplexContract, Contract } from './injectable-multiple-default.ts';

export const ComplexContractSymbol = Symbol.for('ComplexContract');

class Config {
  @InjectableFactory(ComplexContractSymbol)
  static getContract(complex: ComplexContract): Contract {
    return complex;
  }
}

class Consumer {
  @Inject(ComplexContractSymbol)
  contract: Contract;
}
