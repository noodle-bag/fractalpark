import type { SupportedLocale } from '@/i18n/supported-locales';

type Exercise = { definition: string; steps: [string, string] };
type Lesson = { heading: string } & Record<'mandelbrot' | 'burning-ship', Exercise>;

const lessons: Record<SupportedLocale, Lesson> = {
  en: {
    heading: 'Try it in Explorer',
    mandelbrot: {
      definition: 'The Mandelbrot set contains the values of c for which repeated squaring and adding c, starting at zero, stays bounded. For c = −1 the orbit alternates between 0 and −1.',
      steps: [
        'Zoom in where the large heart meets the disk on its left. Look for smaller disks along the edge.',
        'Keep the view fixed and change the palette. Which outlines stay in place as the colors change?',
      ],
    },
    'burning-ship': {
      definition: 'The Burning Ship fractal folds both coordinates to their absolute values before each squaring, then adds c. For example, −1 − 2i folds to 1 + 2i.',
      steps: [
        'Zoom out until you can trace the hull. Compare the two sides of its uneven outline.',
        'Zoom in on a thin spike along the edge. Look for smaller spikes branching from it.',
      ],
    },
  },
  zh: {
    heading: '在探索器中试一试',
    mandelbrot: {
      definition: '曼德勃罗集由满足以下条件的 c 组成：从 0 开始，反复平方并加上 c，所得序列始终有界。例如 c = −1 时，序列在 0 和 −1 之间交替。',
      steps: [
        '放大主心形与左侧圆盘的接触点。沿边界寻找更小的圆盘。',
        '保持视角不变，切换调色板。颜色变化时，哪些轮廓留在原处？',
      ],
    },
    'burning-ship': {
      definition: '燃烧船分形在每次平方前先将实部和虚部分别取绝对值，平方后再加上 c。例如，−1 − 2i 会先折叠成 1 + 2i。',
      steps: [
        '缩小画面，直到能描出船体。比较两侧不对称的轮廓。',
        '放大边缘的一根尖刺，寻找从它分出的更细小尖刺。',
      ],
    },
  },
  es: {
    heading: 'Prueba en el explorador',
    mandelbrot: {
      definition: 'El conjunto de Mandelbrot reúne los valores de c para los que la órbita que parte de cero y repite el cuadrado más c se mantiene acotada. Con c = −1 alterna entre 0 y −1.',
      steps: [
        'Acércate al punto donde el corazón central toca el disco de la izquierda. Busca discos más pequeños en el borde.',
        'Sin mover la vista, cambia la paleta. ¿Qué contornos siguen en el mismo sitio al cambiar los colores?',
      ],
    },
    'burning-ship': {
      definition: 'En Burning Ship se toma el valor absoluto de cada coordenada antes de elevar al cuadrado y sumar c. Por ejemplo, −1 − 2i se transforma primero en 1 + 2i.',
      steps: [
        'Aléjate hasta ver el casco. Compara los dos lados de su contorno irregular.',
        'Amplía una punta fina del borde y busca otras más pequeñas que nazcan de ella.',
      ],
    },
  },
  pt: {
    heading: 'Experimente no explorador',
    mandelbrot: {
      definition: 'O conjunto de Mandelbrot reúne os valores de c para os quais a órbita que parte de zero e repete o quadrado mais c permanece limitada. Com c = −1, ela alterna entre 0 e −1.',
      steps: [
        'Amplie o ponto onde o coração central toca o disco à esquerda. Procure discos menores ao longo da borda.',
        'Mantenha a vista fixa e mude a paleta. Quais contornos continuam no lugar quando as cores mudam?',
      ],
    },
    'burning-ship': {
      definition: 'No Burning Ship, toma-se o valor absoluto de cada coordenada antes de elevar ao quadrado e somar c. Por exemplo, −1 − 2i vira primeiro 1 + 2i.',
      steps: [
        'Afaste a imagem até ver o casco. Compare os dois lados do contorno irregular.',
        'Amplie uma ponta fina na borda. Procure pontas menores que se ramificam a partir dela.',
      ],
    },
  },
  fr: {
    heading: 'À essayer dans l’explorateur',
    mandelbrot: {
      definition: 'L’ensemble de Mandelbrot regroupe les valeurs de c pour lesquelles l’orbite partant de zéro reste bornée quand on répète la mise au carré suivie de l’ajout de c. Pour c = −1, elle alterne entre 0 et −1.',
      steps: [
        'Zoomez là où le cœur central touche le disque de gauche. Cherchez des disques plus petits le long du bord.',
        'Sans déplacer la vue, changez de palette. Quels contours restent en place quand les couleurs changent ?',
      ],
    },
    'burning-ship': {
      definition: 'Pour Burning Ship, on prend la valeur absolue de chaque coordonnée avant de mettre le nombre au carré puis d’ajouter c. Ainsi, −1 − 2i devient d’abord 1 + 2i.',
      steps: [
        'Dézoomez jusqu’à distinguer la coque. Comparez les deux côtés de son contour irrégulier.',
        'Agrandissez une pointe fine du bord. Repérez les petites pointes qui s’en détachent.',
      ],
    },
  },
  ko: {
    heading: '탐색기에서 해 보기',
    mandelbrot: {
      definition: '만델브로 집합은 0에서 시작해 제곱한 뒤 c를 더하는 과정을 반복해도 수열이 유계인 c의 집합입니다. c = −1이면 0과 −1이 번갈아 나타납니다.',
      steps: [
        '중앙의 하트와 왼쪽 원판이 만나는 곳을 확대하세요. 경계를 따라 작은 원판을 찾아보세요.',
        '화면을 고정하고 팔레트를 바꿔 보세요. 색이 바뀌어도 어느 윤곽이 제자리에 있나요?',
      ],
    },
    'burning-ship': {
      definition: '버닝 쉽은 실수부와 허수부에 각각 절댓값을 취한 다음 복소수를 제곱하고 c를 더합니다. 예를 들어 −1 − 2i는 먼저 1 + 2i가 됩니다.',
      steps: [
        '선체가 보일 때까지 축소해 보세요. 울퉁불퉁한 윤곽의 양쪽을 비교하세요.',
        '가장자리의 가느다란 돌기를 확대하고 그곳에서 갈라져 나온 작은 돌기를 찾아보세요.',
      ],
    },
  },
  ru: {
    heading: 'Попробуйте в исследователе',
    mandelbrot: {
      definition: 'Множество Мандельброта состоит из значений c, для которых орбита из нуля остаётся ограниченной при повторении операции возведения в квадрат и прибавления c. При c = −1 чередуются 0 и −1.',
      steps: [
        'Увеличьте место касания центрального сердца и левого диска. Найдите вдоль границы диски поменьше.',
        'Не сдвигая изображение, смените палитру. Какие контуры остались на месте при смене цветов?',
      ],
    },
    'burning-ship': {
      definition: 'В формуле «Горящий корабль» сначала берут модули обеих координат, затем возводят число в квадрат и прибавляют c. Например, −1 − 2i сначала превращается в 1 + 2i.',
      steps: [
        'Уменьшите масштаб, чтобы увидеть корпус корабля. Сравните две стороны его неровного контура.',
        'Приблизьте тонкий выступ на краю. Найдите более мелкие выступы, отходящие от него.',
      ],
    },
  },
};

export function getGuideExercise(locale: SupportedLocale, slug: string) {
  if (slug !== 'mandelbrot' && slug !== 'burning-ship') return;
  const lesson = lessons[locale];
  if (lesson) return { heading: lesson.heading, ...lesson[slug] };
}
