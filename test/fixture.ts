// The map the tests draw: a frozen copy, so rewording the shipped example does not disturb them.
import type { Status } from '../src/shared/model.ts';

function block(
  id: string,
  label: string,
  kind: string,
  status: Status,
  parent: string | null,
  summary: string,
  inputs: string[],
  outputs: string[],
  files: string[]
) {
  return { id, label, kind, summary, status, parent, inputs, outputs, files };
}

export const graph = {
  title: 'Cat/dog classifier',
  nodes: [
    block('camera', 'Camera input', 'input', 'built', null, 'Captures a frame whenever motion is detected at the door.', ['motion trigger'], ['raw image'], ['src/camera.py']),
    block('preprocess', 'Preprocessing', 'process', 'built', null, 'Crops, resizes and normalises the frame for the model.', ['raw image'], ['image tensor'], ['src/preprocess']),
    block('crop', 'Animal crop', 'process', 'built', 'preprocess', 'Finds the animal in the frame and crops to it.', ['raw image'], ['cropped image'], ['src/preprocess/crop.py']),
    block('normalise', 'Resize and normalise', 'process', 'built', 'preprocess', 'Scales to 224x224 and applies the training mean and deviation.', ['cropped image'], ['image tensor'], ['src/preprocess/normalise.py']),
    block('model', 'Classifier', 'model', 'building', null, 'Predicts cat or dog with a confidence score.', ['image tensor'], ['label', 'confidence'], ['src/model']),
    block('backbone', 'Feature backbone', 'model', 'built', 'model', 'Pretrained network that turns the image into features.', ['image tensor'], ['feature vector'], ['src/model/backbone.py']),
    block('head', 'Cat/dog head', 'model', 'building', 'model', 'Two-class layer trained on our own photos.', ['feature vector'], ['label', 'confidence'], ['src/model/head.py']),
    block('decide', 'Decision rules', 'process', 'planned', null, 'Chooses an action from the label, ignoring low-confidence predictions.', ['label', 'confidence'], ['action'], []),
    block('door', 'Pet door', 'output', 'planned', null, 'Unlocks the flap for the cat and keeps it shut for the dog.', ['action'], [], []),
    block('notify', 'Phone alert', 'output', 'planned', null, 'Sends a photo and the decision to the owner.', ['action', 'raw image'], [], []),
  ],
  edges: [
    { from: 'camera', to: 'crop', label: 'raw image', main: true },
    { from: 'crop', to: 'normalise', label: 'cropped image', main: true },
    { from: 'normalise', to: 'backbone', label: 'image tensor', main: true },
    { from: 'backbone', to: 'head', label: 'feature vector', main: true },
    { from: 'head', to: 'decide', label: 'label, confidence', main: true },
    { from: 'decide', to: 'door', label: 'open or stay shut', main: true },
    { from: 'decide', to: 'notify', label: 'decision' },
    { from: 'camera', to: 'notify', label: 'raw image' },
  ],
};

// A large project, mapped in layers: the top level as its first map leaves it, and the inside of
// one block as it is drawn later. The file list stands in for the project the canvas would count.
const part = (id: string, label: string, kind: string, summary: string, files: string[], more: object = {}) => ({
  id, label, kind, summary, status: 'built' as Status, files, ...more,
});

export const big = {
  title: 'Language toolkit',
  about: 'Ready-made language models: pick a task, and it finds a model, prepares the text and gives an answer.',
  nodes: [
    part('tasks', 'Ready-made tasks', 'input', 'Where people start: one call for a whole job, such as summing up a text.', ['src/toolkit/tasks'], { deeper: true }),
    part('chooser', 'Model chooser', 'process', 'Works out which model fits a name the user gave.', ['src/toolkit/chooser']),
    part('text', 'Text preparation', 'process', 'Turns words into the numbers a model reads, and back again.', ['src/toolkit/text'], { deeper: true }),
    part('models', 'The models', 'model', 'Hundreds of language models, each in a folder of its own.', ['src/toolkit/models'], { deeper: true }),
    part('core', 'Shared model core', 'process', 'What every model is built on: loading, saving and writing out text.', ['src/toolkit/core'], { deeper: true }),
    part('library', 'Online model library', 'external', 'The website that trained models are downloaded from.', []),
  ],
  edges: [
    { from: 'tasks', to: 'chooser', label: 'the job to do', main: true },
    { from: 'chooser', to: 'models', label: 'the model picked', main: true },
    { from: 'tasks', to: 'text', label: 'the words to read' },
    { from: 'text', to: 'models', label: 'text as numbers' },
    { from: 'models', to: 'core', label: 'shared building blocks', main: true },
    { from: 'library', to: 'core', label: 'downloaded model files' },
  ],
};

/** .vibecanvas/inside/models.json, as the agent writes it when asked to draw the inside of "The models". */
export const bigInside = {
  of: 'models',
  nodes: [
    part('model-list', 'List of all models', 'store', 'Names every model and where its folder is.', ['src/toolkit/models/__init__.py']),
    part('one-model', 'One model, for example BERT', 'model', 'A single model: its settings, its layers and how it reads text. All the others are built alike.', ['src/toolkit/models/bert']),
    part('other-models', 'The other 575 models', 'many', 'Every other model. Each sits in its own folder and is built like the example.', ['src/toolkit/models'], { deeper: true }),
  ],
  edges: [
    { from: 'chooser', to: 'model-list', label: 'the model picked', main: true },
    { from: 'model-list', to: 'one-model', label: 'which folder to load', main: true },
    { from: 'model-list', to: 'other-models', label: 'which folder to load' },
    { from: 'text', to: 'one-model', label: 'text as numbers' },
    { from: 'one-model', to: 'core', label: 'shared building blocks', main: true },
    { from: 'other-models', to: 'core', label: 'shared building blocks' },
  ],
};

/** The top level again, as the agent leaves it once the inside of "The models" is drawn. */
export const bigOpened = {
  ...big,
  nodes: big.nodes.map((n) => (n.id === 'models' ? part('models', n.label, n.kind, n.summary, []) : n)),
  edges: big.edges.filter((e) => !(e.from === 'chooser' && e.to === 'models') && !(e.from === 'text' && e.to === 'models') && !(e.from === 'models' && e.to === 'core')),
};

/** The project's files: 3,036 of them under the models folder, in 576 folders. */
export function bigFiles(): string[] {
  const many = (folder: string, n: number) => Array.from({ length: n }, (_, i) => `${folder}/part${i}.py`);
  return [
    ...many('src/toolkit/tasks', 46),
    ...many('src/toolkit/chooser', 9),
    ...many('src/toolkit/text', 58),
    ...many('src/toolkit/core', 321),
    'src/toolkit/models/__init__.py',
    ...many('src/toolkit/models/bert', 10),
    ...Array.from({ length: 575 }, (_, i) => many(`src/toolkit/models/model${i}`, i < 150 ? 6 : 5)).flat(),
    'README.md',
  ];
}

/** One model as Codex prints it, with only what the canvas reads of it: Codex says a great deal more. */
const codexModel = (slug: string, display_name: string, description: string, priority: number, levels: string, more: object = {}) => ({
  slug,
  display_name,
  description,
  visibility: 'list',
  priority,
  supported_reasoning_levels: levels.split(' ').map((effort) => ({ effort, description: 'What Codex says of ' + effort })),
  upgrade: null,
  ...more,
});
/**
 * What Codex prints when it is asked for its models, a few of each sort: new and old, one that
 * has been followed up, one that is not for picking, and one with a way of working among its
 * levels that is no level of effort. They are not printed in the order its own picker has them in.
 */
export const codexCatalogue = {
  models: [
    codexModel('gpt-6.3-astra', 'GPT-6.3-Astra', 'Our most capable and intuitive model.', 2, 'low medium high xhigh max ultra persistent'),
    codexModel('gpt-6.2-sol', 'GPT-6.2-Sol', 'Fast, go-to model for coding and everyday work.', 1, 'low medium high xhigh max ultra'),
    codexModel('gpt-6.2-astra', 'GPT-6.2-Astra', 'Previous generation model for complex coding and professional work.', 3, 'low medium high xhigh max ultra'),
    codexModel('gpt-6.1-terra', 'GPT-6.1 Terra', 'Efficient model that excels at visual understanding and computer use.', 4, 'low medium high xhigh max ultra'),
    codexModel('gpt-6-sol', 'GPT-6-Sol', 'Legacy model for coding and everyday work.', 7, 'low medium high xhigh max ultra'),
    codexModel('gpt-6-luna', 'GPT-6-Luna', 'Fast and affordable model for easier tasks.', 8, 'low medium high xhigh max'),
    codexModel('gpt-5.5', 'GPT-5.5', 'Legacy coding model.', 14, 'low medium high xhigh', { upgrade: { model: 'gpt-6-sol' } }),
    codexModel('codex-auto-review', 'Codex Auto Review', 'Automatic approval review model for Codex.', 43, 'low medium high xhigh max', { visibility: 'hide' }),
  ],
};
