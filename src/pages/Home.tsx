import { platformLogo, PLATFORM_NAME } from '../chrome/loading';
import { useUnifiedNavigation } from '../window/system/platform';
import { SCENES, sceneUrlOf } from '../config/scenes';
import './Home.css'

function Home() {

  const { navigate } = useUnifiedNavigation();

  /** Opens the first listed scene (`src/config/scenes.ts`). */
  const handleButtonClick = (): void => {
    navigate('/play', { sceneUrl: sceneUrlOf(SCENES[0]) });
  };

  return (
    <div id="splash">
      <main className="splash-center">
        <a href="https://codewrx.ai" target="_blank" rel="noreferrer">
          <img src={platformLogo} className="splash-logo" alt={`${PLATFORM_NAME} logo`} />
        </a>
      </main>
      <footer className="splash-footer">
        <small><a href="" onClick={(e) => { e.preventDefault(); handleButtonClick(); }} >Under Construction</a></small>
      </footer>
    </div>
  )
}

export default Home;
