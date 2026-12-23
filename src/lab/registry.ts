// Every experiment in Particle Playground is listed here. To add one:
//   1. create src/lab/experiments/<id>/definition.ts exporting an ExperimentDefinition
//   2. create src/lab/experiments/<id>/sim.ts exporting `create` (ExperimentModule)
//   3. add the definition to EXPERIMENTS below and a section with id="<notes>" to lab/notes/index.html
import type { ExperimentDefinition } from './types';
import { sandboxDefinition } from './experiments/sandbox/definition';
import { slitsDefinition } from './experiments/slits/definition';
import { nbodyDefinition } from './experiments/nbody/definition';
import { blackholeDefinition } from './experiments/blackhole/definition';
import { whiteholeDefinition } from './experiments/whitehole/definition';
import { whatifDefinition } from './experiments/whatif/definition';
import { gasDefinition } from './experiments/gas/definition';

export const EXPERIMENTS: ExperimentDefinition[] = [sandboxDefinition, slitsDefinition, nbodyDefinition, blackholeDefinition, whiteholeDefinition, whatifDefinition, gasDefinition];

export function findExperiment(id: string | null | undefined): ExperimentDefinition | undefined {
  return EXPERIMENTS.find((e) => e.id === id);
}
