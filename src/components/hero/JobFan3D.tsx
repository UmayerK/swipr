import { useMemo, useRef, useState } from 'react'
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber'
import { useCursor } from '@react-three/drei'
import * as THREE from 'three'
import { jobs } from '../../lib/jobs'
import { createJobCardTexture } from './jobCardTexture'

const CARD_W = 1.62
const CARD_H = 2.43
const RADIUS = 7.2
const ANGLE_STEP = 0.205 // radians between cards
const GROUP_Y = -1.45 // base height of the fan (higher = closer to the wordmark)

interface FanProps {
  reduced: boolean
}

function Card({
  texture,
  index,
  count,
  reduced,
}: {
  texture: THREE.CanvasTexture
  index: number
  count: number
  reduced: boolean
}) {
  const ref = useRef<THREE.Group>(null!)
  const hover = useRef(0) // smoothed 0→1 hover amount
  const [hovered, setHovered] = useState(false)
  useCursor(hovered)

  const angle = (index - (count - 1) / 2) * ANGLE_STEP

  // resting transform on the arc
  const base = useMemo(() => {
    const x = Math.sin(angle) * RADIUS
    const z = Math.cos(angle) * RADIUS - RADIUS
    return { x, z, ry: -angle * 0.9 }
  }, [angle])

  const introDelay = Math.abs(index - (count - 1) / 2) * 0.06

  useFrame((state) => {
    const g = ref.current
    if (!g) return
    const t = state.clock.elapsedTime

    // intro: cards rise + spread into place
    const intro = reduced ? 1 : THREE.MathUtils.clamp((t - introDelay) / 1.1, 0, 1)
    const eased = 1 - Math.pow(1 - intro, 3)

    // smoothed hover amount so each card lifts/settles independently
    hover.current = THREE.MathUtils.lerp(hover.current, hovered ? 1 : 0, 0.16)
    const h = hover.current

    // idle bob, phase-offset per card (suppressed while hovering)
    const bob = reduced ? 0 : Math.sin(t * 0.9 + index) * 0.045 * (1 - h)

    g.position.x = base.x * eased
    g.position.z = base.z * eased + h * 1.5
    g.position.y = (1 - eased) * -2.2 + bob + h * 0.55
    g.rotation.y = base.ry * eased * (1 - h * 0.8) // straighten toward camera on hover
    g.scale.setScalar(1 + h * 0.13)
  })

  const onOver = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation()
    setHovered(true)
  }
  const onOut = () => setHovered(false)
  const onClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation()
    document.getElementById('demo')?.scrollIntoView({ behavior: 'smooth' })
  }

  return (
    <group ref={ref}>
      <mesh
        onPointerOver={onOver}
        onPointerOut={onOut}
        onClick={onClick}
        renderOrder={hovered ? 20 : 0}
      >
        <planeGeometry args={[CARD_W, CARD_H]} />
        <meshBasicMaterial
          map={texture}
          transparent
          toneMapped={false}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>
    </group>
  )
}

function Fan({ reduced }: FanProps) {
  const group = useRef<THREE.Group>(null!)
  const { viewport } = useThree()

  const textures = useMemo(() => jobs.map((j) => createJobCardTexture(j)), [])

  useFrame((state) => {
    const g = group.current
    if (!g) return

    // hero scroll progress (fan recedes as the page scrolls past the hero)
    const heroH = window.innerHeight
    const p = THREE.MathUtils.clamp(window.scrollY / heroH, 0, 1)

    // mouse parallax
    const px = reduced ? 0 : state.pointer.x
    const py = reduced ? 0 : state.pointer.y

    const targetRotY = px * 0.32
    const targetRotX = 0.16 + py * -0.08 + p * 0.5
    g.rotation.y = THREE.MathUtils.lerp(g.rotation.y, targetRotY, 0.06)
    g.rotation.x = THREE.MathUtils.lerp(g.rotation.x, targetRotX, 0.06)

    // sink + fade out on scroll
    g.position.y = THREE.MathUtils.lerp(g.position.y, GROUP_Y - p * 4, 0.1)
    const op = 1 - p * 1.4
    g.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined
      if (m && 'opacity' in m) m.opacity = THREE.MathUtils.clamp(op, 0, 1)
    })

    // gentle responsive scale
    const s = THREE.MathUtils.clamp(viewport.width / 14, 0.62, 1.05)
    g.scale.setScalar(s)
  })

  return (
    <group ref={group} position={[0, GROUP_Y, 0]} rotation={[0.16, 0, 0]}>
      {textures.map((tex, i) => (
        <Card
          key={i}
          texture={tex}
          index={i}
          count={textures.length}
          reduced={reduced}
        />
      ))}
    </group>
  )
}

/** Warm glow plane sitting behind the fan to mimic the reference's amber haze. */
function Glow() {
  return (
    <mesh position={[0, -0.4, -3]}>
      <planeGeometry args={[26, 12]} />
      <meshBasicMaterial color="#e8a55c" transparent opacity={0.12} />
    </mesh>
  )
}

export default function JobFan3D({ reduced }: { reduced: boolean }) {
  return (
    <Canvas
      dpr={[1, 2]}
      gl={{ antialias: true, alpha: true }}
      camera={{ position: [0, 0.2, 9.5], fov: 42 }}
      style={{ position: 'absolute', inset: 0 }}
    >
      <ambientLight intensity={1.2} />
      <Glow />
      <Fan reduced={reduced} />
    </Canvas>
  )
}
