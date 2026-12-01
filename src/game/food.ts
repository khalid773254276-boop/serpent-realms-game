import * as THREE from "three";
import { PLAY_RADIUS, WATER_LEVEL, type World } from "./world";

export type FoodKind = "apple" | "berry" | "golden";
export interface FoodReward {
  kind: FoodKind;
  hunger: number;
  health: number;
  points: number;
  grow: number;
}

const REWARDS: Record<FoodKind, FoodReward> = {
  apple: { kind: "apple", hunger: 18, health: 2, points: 8, grow: 0.035 },
  berry: { kind: "berry", hunger: 10, health: 5, points: 12, grow: 0.025 },
  golden: { kind: "golden", hunger: 30, health: 12, points: 30, grow: 0.06 },
};

interface FoodNode {
  kind: FoodKind;
  mesh: THREE.Group;
  x: number;
  z: number;
  respawn: number;
  phase: number;
}

/** Stationary edible plants scattered through dry forest clearings. */
export class FoodManager {
  readonly group = new THREE.Group();
  private items: FoodNode[] = [];
  private materials: THREE.Material[] = [];

  constructor(private world: World) {
    this.group.name = "stationary-food";
    const appleMat = new THREE.MeshStandardMaterial({ color: 0xd83b32, roughness: 0.48 });
    const berryMat = new THREE.MeshStandardMaterial({ color: 0x7546bd, roughness: 0.38 });
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xf4bd36, emissive: 0x5a3100, emissiveIntensity: 0.35, roughness: 0.35 });
    const stemMat = new THREE.MeshStandardMaterial({ color: 0x654329, roughness: 0.9 });
    const leafMat = new THREE.MeshStandardMaterial({ color: 0x4d9b45, roughness: 0.75 });
    this.materials.push(appleMat, berryMat, goldMat, stemMat, leafMat);

    const sphere = new THREE.SphereGeometry(0.16, 14, 10);
    const berryGeo = new THREE.SphereGeometry(0.105, 12, 8);
    const stemGeo = new THREE.CylinderGeometry(0.012, 0.016, 0.09, 6);
    const leafGeo = new THREE.SphereGeometry(0.055, 8, 6);
    const specs: {kind:FoodKind,count:number,min:number,max:number}[] = [
      {kind:"apple",count:22,min:10,max:76},
      {kind:"berry",count:18,min:12,max:82},
      {kind:"golden",count:5,min:24,max:88},
    ];
    for (const spec of specs) {
      for (let i=0;i<spec.count;i++) {
        const point=this.findDryPoint(spec.min,spec.max);
        if (!point) continue;
        const mesh=new THREE.Group();
        const mat=spec.kind==="apple"?appleMat:spec.kind==="berry"?berryMat:goldMat;
        if(spec.kind==="berry") {
          for(let b=0;b<3;b++){
            const bead=new THREE.Mesh(berryGeo,berryMat);
            bead.position.set((b-1)*0.095,0.08+(b===1?0.055:0),0);
            bead.castShadow=true; mesh.add(bead);
          }
        } else {
          const fruit=new THREE.Mesh(sphere,mat);
          fruit.scale.set(0.86,1,0.82); fruit.position.y=0.16; fruit.castShadow=true; mesh.add(fruit);
          const stem=new THREE.Mesh(stemGeo,stemMat);
          stem.position.set(0,0.33,0); stem.rotation.z=-0.18; mesh.add(stem);
          const leaf=new THREE.Mesh(leafGeo,leafMat);
          leaf.scale.set(1.3,0.35,0.7); leaf.position.set(0.07,0.32,0); leaf.rotation.z=0.35; mesh.add(leaf);
        }
        mesh.position.set(point.x,point.y,point.z);
        mesh.rotation.y=Math.random()*Math.PI*2;
        mesh.userData.kind=spec.kind;
        this.group.add(mesh);
        this.items.push({kind:spec.kind,mesh,x:point.x,z:point.z,respawn:0,phase:Math.random()*Math.PI*2});
      }
    }
    sphere.dispose(); berryGeo.dispose(); stemGeo.dispose(); leafGeo.dispose();
  }

  private findDryPoint(min:number,max:number) {
    for(let tries=0;tries<90;tries++){
      const a=Math.random()*Math.PI*2, r=min+Math.random()*(max-min);
      const x=Math.cos(a)*r,z=Math.sin(a)*r;
      if(Math.hypot(x,z)>PLAY_RADIUS-5) continue;
      const y=this.world.groundHeight(x,z);
      if(y<WATER_LEVEL+0.35 || this.world.treeNearish(x,z,1.1)) continue;
      return {x,y,z};
    }
    return null;
  }

  update(dt:number, px:number, pz:number, viewDist:number, active:boolean) {
    for(const item of this.items){
      if(item.respawn>0){
        item.respawn=Math.max(0,item.respawn-dt);
        if(item.respawn===0) item.mesh.visible=true;
      }
      const d=Math.hypot(item.x-px,item.z-pz);
      item.mesh.visible=item.respawn===0 && d<viewDist;
      if(item.mesh.visible){
        item.mesh.position.y=this.world.groundHeight(item.x,item.z)+0.04+
          Math.sin((performance.now()/1000)*1.5+item.phase)*0.018;
      }
    }
  }

  tryCollect(x:number,y:number,z:number):FoodReward|null {
    let best:FoodNode|undefined, bestD=Infinity;
    for(const item of this.items){
      if(item.respawn>0 || !item.mesh.visible) continue;
      const d=Math.hypot(item.x-x,item.z-z);
      const vertical=Math.abs((this.world.groundHeight(item.x,item.z)+0.16)-y);
      if(d<0.62 && vertical<1.4 && d<bestD){best=item;bestD=d;}
    }
    if(!best) return null;
    best.mesh.visible=false;
    best.respawn=18;
    return REWARDS[best.kind];
  }

  reset() {
    for(const item of this.items){item.respawn=0;item.mesh.visible=true;}
  }

  dispose() {
    for(const item of this.items){
      item.mesh.traverse(o=>{const m=o as THREE.Mesh;if(m.isMesh)m.geometry.dispose();});
    }
    for(const m of this.materials)m.dispose();
    this.items.length=0; this.group.clear();
  }
}
