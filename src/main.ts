import { GameManager } from './core/GameManager';

const game = new GameManager();
// ?manual stops the render loop so automated tests can step the game themselves.
game.manual = new URLSearchParams(location.search).has('manual');
game.start(document.getElementById('app')!).then(() => { (window as unknown as { kb: GameManager }).kb = game; }).catch((e: unknown) => {
  console.error(e);
  game.ui?.failed(/webgl|context/i.test(String(e)) ? 'This browser could not start WebGL 2. Turn on hardware acceleration or try another browser.' : `The game could not start: ${e instanceof Error ? e.message : e}`);
});
