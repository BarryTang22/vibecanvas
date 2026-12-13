// A small map to try the canvas with: a cat/dog classifier that acts on its prediction.
import type { Status } from '../shared/model.ts';

function block(
  id: string,
  label: string,
  kind: string,
  status: Status,
  parent: string | null,
  summary: string,
  story: string,
  inputs: string[],
  outputs: string[],
  files: string[]
) {
  return { id, label, kind, summary, story, status, parent, inputs, outputs, files };
}

// Worded the way the agent guide asks: for someone who has never programmed.
export const graph = {
  title: 'Smart pet door',
  about: 'A pet door with a camera. When an animal walks up, it works out whether it is the cat or the dog, and opens only for the cat.',
  nodes: [
    block('camera', 'Camera at the door', 'input', 'built', null, 'Takes a photo when something moves at the door.',
      'Something moves outside, so the camera takes a photo. This is how the door first notices a visitor.', ['movement at the door'], ['photo'], ['src/camera.py']),
    block('preprocess', 'Tidy up the photo', 'process', 'built', null, 'Cuts the photo down to just the animal and shrinks it.',
      'The photo is trimmed to just the animal and made small, like cropping a picture before sending it, so the next step has less to look at.', ['photo'], ['small, tidy photo'], ['src/preprocess']),
    block('crop', 'Find the animal', 'process', 'built', 'preprocess', 'Finds where the animal is and cuts away the rest.',
      'Most of the photo is doorstep and garden. This step finds the animal and cuts everything else away.', ['photo'], ['photo of just the animal'], ['src/preprocess/crop.py']),
    block('normalise', 'Shrink to a standard size', 'process', 'built', 'preprocess', 'Makes every photo the same size and brightness.',
      'Every photo is made the same size and brightness, the way a passport photo has to follow fixed rules, so they can all be judged the same way.', ['photo of just the animal'], ['small, tidy photo'], ['src/preprocess/normalise.py']),
    block('model', 'Decide: cat or dog?', 'model', 'building', null, 'Looks at the photo and says cat or dog, and how sure it is.',
      'This is the part that has learned from many example photos. It looks at the tidy photo and answers: cat or dog, and how sure it is.', ['small, tidy photo'], ['cat or dog', 'how sure'], ['src/model']),
    block('backbone', 'Notice the shapes', 'model', 'built', 'model', 'Picks out ears, snout, fur and other shapes in the photo.',
      'First it picks out what is in the photo: pointed ears, a long snout, the texture of fur. It does not decide anything yet, it only notices.', ['small, tidy photo'], ['list of what it noticed'], ['src/model/backbone.py']),
    block('head', 'Make the call', 'model', 'building', 'model', 'Weighs what was noticed and answers cat or dog.',
      'Then it weighs up what was noticed and makes the call: cat or dog, with a number for how sure it is. It learned this from photos of our own pets.', ['list of what it noticed'], ['cat or dog', 'how sure'], ['src/model/head.py']),
    block('decide', 'Choose what to do', 'process', 'planned', null, 'Turns the answer into an action, and does nothing when unsure.',
      'An answer is not yet an action. This step decides what to do with it, and if the answer was not sure enough, it plays safe and keeps the door shut.', ['cat or dog', 'how sure'], ['open or stay shut'], []),
    block('door', 'The pet door', 'output', 'planned', null, 'Unlocks for the cat and stays shut for the dog.',
      'Finally the door itself: it unlocks for the cat and stays shut for the dog.', ['open or stay shut'], [], []),
    block('notify', 'Message to your phone', 'output', 'planned', null, 'Sends you the photo and what the door did.',
      'You get a message on your phone with the photo and what the door did, so you can check on it.', ['what was decided', 'photo'], [], []),
  ],
  edges: [
    { from: 'camera', to: 'crop', label: 'the photo', main: true },
    { from: 'crop', to: 'normalise', label: 'just the animal', main: true },
    { from: 'normalise', to: 'backbone', label: 'tidy photo', main: true },
    { from: 'backbone', to: 'head', label: 'what it noticed', main: true },
    { from: 'head', to: 'decide', label: 'cat or dog, how sure', main: true },
    { from: 'decide', to: 'door', label: 'open or stay shut', main: true },
    { from: 'decide', to: 'notify', label: 'what was decided' },
    { from: 'camera', to: 'notify', label: 'the photo' },
  ],
};
