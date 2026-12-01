import { waitMenu, canvasShot } from "./lib.mjs";
export default {
  viewport: { width: 800, height: 450 },
  async run(page) {
    await waitMenu(page);
    await canvasShot(page, "menu", 2);
    // elevated overview of the forest (manual camera)
    await canvasShot(page, "overview", 1, 0.016, `e.menuCamera = () => {}; e.camera.position.set(-18, 9, 22); e.camera.lookAt(10, 3, -10); e.camera.fov = 65; e.camera.updateProjectionMatrix();`);
  },
};
