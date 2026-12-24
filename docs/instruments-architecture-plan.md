# 画面上的仪器：统一模型的重构方案

状态：**方案稿 v1，2026-12-17；实施进度见 §6（P0、P1 已完成）。** 起因是用户要求"从底层思考：基础仪器（温度计、thermoruler、thermoprotractor、heat flow arrow）和新加的 16 种虚拟传感器，应该怎么设计最合理"。本稿是讨论后的结论。标"待定"的地方写了默认做法，用户没有另说就按默认做。

## 0. 一句话结论

**统一代码里的模型，不合并 Firestore 里的存储。**

画面上现在有 20 种仪器（2026-12-18 起是 18 种：Area 和 Rate 并进了温度计，见 §6 末尾），分存三处，各有一套选中、菜单、图表和绘制。它们其实是同一件事的不同组合：**形状**（取哪些像素）× **读法**（变成什么量）× **物理换算**（再乘上什么常数）。把这三个轴写进一张登记表，读入时把三处存储合成一个内存里的仪器列表，上层（选中、撤销、开场快照、AI 读取、Type 菜单、交互）只做一套。存储、存量实验和旧版 app 都不动。

## 1. 现状和它带来的问题

| | 温度计 | 线类（thermoruler、thermoprotractor、heat flow arrow） | 虚拟传感器（16 种） |
|---|---|---|---|
| 存储 | 子集合 `experiments/{id}/thermometers/{id}`，顺序在 `thermometersId` | 实验文档的 `profileLines` 数组 | 实验文档的 `sensors` 数组 |
| 类型 | `Thermometer` | `ProfileLine`（`arc` / `flow` / `path`） | `VirtualSensor`（`kind`） |
| 算术 | `utils/thermalFrame` | `measure/core/probeShapes.ts`、`regionSample.ts` | `measure/core/virtualSensors.ts` |
| 选中 | `frameSelection`，可混合多选 | 同左 | `useSensorUi.selectedId`，单选 |
| 撤销 / 重做 | 有 | 有 | 没有 |
| 访客开场快照 `presentation` | 带 | 带 | 不带 |
| AI 读取 | 有 | 只有直的 thermoruler | 没有 |
| 图表 | T(t) | T(r)、T(θ) | Sensor log |
| app 界面 | 有 | 有 | 没有（只有算术） |

由此产生的问题：

- Type 转换只在面类 6 种之间可用，规则写在网站单独的 `sensors/regionTypes.ts` 里。
- 温度计带上测温区后和 Area sensor 读的是同一块像素，却不能互转。
- Heat flow arrow 和 Heat flux sensor 读同一个量，两处实现。
- 每加一种仪器，要在算术、绘制、菜单、设置、图表里各改一遍。
- 读入 `sensors` 时不认识的 `kind` 被 `cleanSensors` 丢弃，之后整个数组写回。将来 app 有了传感器界面，旧版 app 保存一次就会删掉它不认识的新种类。

## 2. 模型

### 2.1 三个轴

**形状**：两类。

| 类 | 形态 | 取样结果 |
|---|---|---|
| 点面 | 点、矩形、椭圆（点是面的零尺寸形态） | 一组带坐标的像素 |
| 线 | 线段、折线、弧、闭合环 | 沿路径排好序的一串温度 |

差分温度计和 Emissivity sensor 是"多个点面"的组合，这是仪器的结构，不是第三类形状。

**读法**：14 种，每种显式列出它支持的形态（白名单，不是"同类形状全部可用"）。

| 形状类 | 读法 | 输出 |
|---|---|---|
| 点面 | temperature | 平均温度 |
| 点面 | stats | σ、最高、最低 |
| 点面 | distribution | 中位数、中间 90% 的范围，画直方图 |
| 点面 | isotherm | 越过阈值的占比、面积 |
| 点面 | hotSpot | 热点温度、位置 |
| 点面 | flow | 梯度大小、方向，画箭头 |
| 线 | profile | 整条温度曲线 |
| 线 | gradient | 沿线斜率 |
| 线 | front | 越过阈值的位置 |
| 线 | edge | 最陡处的位置、阶跃 |
| 线 | width | 半高宽、峰高、峰值 |
| 线 | extremes | 最热最冷、差值、最热方向 |
| 多点面 | difference | 各探针相对 A 的差 |
| 多点面 | emissivity | B 处的发射率 |

**物理换算**：套在读法输出上的一层，带参数。

| 换算 | 公式 | 参数 |
|---|---|---|
| conduction | q = k·\|∇T\| | 导热系数 k，需要长度标尺 |
| heatLoss | q = εσ(T⁴ − T₀⁴) + h(T − T₀)，P = q × 面积 | ε、T₀、h；P 需要长度标尺 |
| calorimeter | Q = m·c·(T − T 起点)，P = m·c·dT/dt | 质量、比热 |

**时间算子**：加在任何数值读数上，声明式。现在 `sensorSeries` 里 5 个种类在一个 switch 里各自调同一个求导函数，改成在读数上声明。

- `ddt`：对时间求导（Rate 的 dT/dt、Front / Edge / Hot-spot 的速度、Calorimeter 的功率）。
- `sinceStart`：减去第一帧的值（Calorimeter 的 Q）。

### 2.2 登记表

20 种仪器各占一行。用户看到的名字、卡片和工具栏按钮都来自这张表。

| 仪器 | 形态 | 读法 | 换算 / 时间算子 | 存储 |
|---|---|---|---|---|
| Thermometer | 点 / 矩形 / 椭圆 | temperature | — | thermometers |
| Rate sensor | 点 | temperature | ddt | sensors |
| Differential thermometer | 2–6 个点面，A 为参考 | difference | — | sensors |
| Emissivity sensor | 2 个点 | emissivity | — | sensors |
| Area sensor | 矩形 / 椭圆 | stats | — | sensors |
| Distribution sensor | 矩形 / 椭圆 | distribution | — | sensors |
| Isotherm area sensor | 矩形 / 椭圆 | isotherm | — | sensors |
| Hot-spot tracker | 矩形 / 椭圆 | hotSpot | ddt | sensors |
| Calorimeter sensor | 矩形 / 椭圆 | temperature | calorimeter、sinceStart、ddt | sensors |
| Heat loss sensor | 矩形 / 椭圆 | temperature | heatLoss | sensors |
| Heat flux sensor | 圆盘 / 矩形 | flow | conduction | sensors |
| Heat flow arrow | 椭圆 / 矩形 | flow | — | profileLines |
| Thermoruler | 线段 / 折线 | profile | — | profileLines |
| Thermoprotractor | 弧（1–5 圈） | profile | — | profileLines |
| Ring sensor | 闭合环（圆 / 椭圆） | extremes | — | sensors |
| Gradient ruler | 线段 | gradient | conduction | sensors |
| Front sensor | 线段 | front | ddt | sensors |
| Edge sensor | 线段 | edge | ddt | sensors |
| Width sensor | 线段 | width | — | sensors |
| Length scale | 线段 | 无（标定） | — | sensors |

Length scale 在模型里是画面的标定，不是仪器；存储上仍是 `sensors` 里 `kind: 'scale'` 的一项，不动。

### 2.3 类型（示意）

```ts
type ShapeForm = 'point' | 'rect' | 'ellipse' | 'segment' | 'polyline' | 'arc' | 'ring';

interface InstrumentSpec {
  kind: InstrumentKind;            // 'thermometer' | 'ruler' | 'protractor' | 'heatFlow' | SensorKind
  name: string;
  shapeClass: 'spot' | 'path';
  forms: ShapeForm[];              // 白名单
  probes?: { min: number; max: number };   // 多点面的仪器
  reading: ReadingKind;
  conversion?: ConversionKind;
  channels: ChannelSpec[];         // 每个可带 derive: { op: 'ddt' | 'sinceStart'; of: string }
                                   // 和 meaning：跨类型同义的读数用同一个标识（§4.5）
  typeGroup?: string;              // 同组的仪器可以原地互换（§4.3）
  store: 'thermometers' | 'profileLines' | 'sensors';
  labelPrefix: 'T' | 'R' | 'P' | 'H' | 'S';
}

interface Instrument {             // 只在内存里
  id: string;
  kind: InstrumentKind;
  name?: string;
  colorIndex?: number;
  shape: Shape;                    // 归一化坐标
  params: Record<string, number | boolean>;
  source: Thermometer | ProfileLine | VirtualSensor;   // 它在存储里的原样，写回用
}
```

## 3. 分层

| 层 | 内容 | 位置 | 这次动不动 |
|---|---|---|---|
| 1 存储 | 三处，字段不变 | Firestore | 不动 |
| 2 适配 | 三处 ↔ `Instrument[]`；增删改按 `store` 分发到现有的 store action | 网站 `src/pages/experimentAnalyzer/instruments/` | 新写 |
| 3 核心 | 登记表、形状取样、读法、换算、时间算子 | app 仓库 `src/lib/`，`npm run sync:lab-core` 同步到 `src/measure/core/` | 登记表新写；算术分层放最后一期（P6，已完成） |
| 4 上层共用 | 选中、撤销、开场快照、AI 读取、Type 菜单、拖拽和命中 | 网站 | 逐项并入 |
| 5 各自保留 | 每种仪器的外观；各张图表（T(t) 和 Sensor log 并成一张时间图，其余各是各的图；每张都向所有仪器开放，§4.4） | 网站 | 外观不合并 |

第 5 层不合并的理由：

- **外观**：每种仪器画成它自己的样子（Charles 要量角器像真的量角器）。`sensorMarker.tsx` 和 `shapedLine.tsx` 各一千多行，大部分是外观，拆不成"几套手柄加一小段装饰"。
- **图表**：图表按横轴分，一种横轴一张图。T(t) 和 Sensor log 横轴都是时间，并成一张；用户 2026-12-15 定的"每个传感器一条带、不按单位并轴"在合并后的图里照旧。谁能进哪张图不再按仪器存在哪里分，见 §4.4。
- **菜单和设置**：由登记表生成默认项，每种仪器可以覆盖。Settings 只放参数，不放读数的选择（§4.5），所以差分温度计的设置窗没有 Readings 列表不再是例外。用户已定的其他例外照旧：Heat flux 的 Arrows 只在右键菜单；Heat flux 按对角缩放，Ring 按中心缩放；参考探针永远是 A。

## 4. 界面

### 4.1 工具栏弹出条

按点、线、面分三段，细分隔线隔开。面类加一个 Area，作为面类 6 种的入口。

```
│ Thermometer │ Thermoruler  Protractor │ Area  Heat flow │ More │
```

### 4.2 More 弹窗

- 分组从 7 个物理主题改成 3 个几何组：Points、Lines、Areas。顶部一排筛选：All / Points / Lines / Areas。
- 四种基础仪器也有卡片，弹窗是全部仪器的目录。
- Length scale 不占卡片，放顶部一行状态条：未设置时给 Add，设置后显示换算比例。
- 卡片只留缩略图、名字、读数符号、一句 what；use 那段挪到悬停。
- 卡片上两个标记：需要录像、需要长度标尺。照片集上只有时间读数的卡片置灰。
- 面类 6 种仍各占一张卡片（用户 2026-12-16 定）。

### 4.3 仪器自己的右键菜单

现在是两个组件、三种写法：温度计和线类的菜单在 `thermometers/playerContextMenu.tsx`（Rename、各自的子菜单、Delete），传感器的在 `sensors/sensorMenu.tsx`（没有 Rename，有 Settings，Delete 是红色）。新版是一个组件，20 种仪器同一个骨架，五段，顺序固定，没有的项不出现（不置灰）。

```
● S3 · Area sensor              标题行：色点、标签、类型全名，不可点
──────────────────────
Type            ▸               ① 读什么
Reading         ▸
──────────────────────
Measuring Area  ▸               ② 形状
Rings           ▸
Add Point
Delete Point B
──────────────────────
Arrows          ▸               ③ 画面上怎么画
──────────────────────
Rename                          ④ 这个仪器本身
Settings
──────────────────────
Delete                          ⑤ 红色
```

各段在每种仪器上有什么：

| 仪器 | ① Type | ② 形状 | ③ 显示 | ④ |
|---|---|---|---|---|
| Thermometer | P5 起 | Measuring Area：Point / Rectangle / Ellipse | — | Rename |
| Rate sensor | P5 起 | — | — | Rename、Settings |
| Differential thermometer | pair 组（仅两个探针时） | Measuring Area (B)、Add Point、Delete Point B | — | Rename、Settings |
| Emissivity sensor | pair 组 | — | — | Rename、Settings |
| 面类 6 种 | region 组 | Measuring Area：Rectangle / Ellipse | — | Rename、Settings |
| Heat flux sensor | — | Measuring Area：Circle / Rectangle | Arrows：Large and Small / Large Only / Small Only | Rename、Settings |
| Heat flow arrow | — | Measuring Area：Ellipse / Rectangle | Arrows ▸ Style、Density、Size | Rename |
| Thermoruler | — | Add Point、Delete Point | — | Rename |
| Thermoprotractor | — | Rings：1–5 | — | Rename |
| Ring sensor | — | Measuring Area：Circle / Ellipse | — | Rename、Settings |
| Gradient / Front / Edge / Width | line 组 | — | — | Rename、Settings |
| Length scale | — | — | — | Settings |

规则：

- **Type 子菜单**：单选，当前项打勾，每行右侧写该类型的读数符号，照片集上没有读数的标"需要录像"。选完菜单不关（现有单选子菜单的做法），画面立即变。
- **Reading 子菜单**：标签显示哪个读数，单选，每行带当前值。有两个以上读数的仪器才有（上表没有单列这一项）。细则在 §4.5。
- **右键的位置决定针对谁**：点在差分温度计的某个探针上，② 里是这个探针的 Measuring Area (B) 和 Delete Point B；点在折叠 thermoruler 的拐点上是 Delete Point，点在线身上是 Add Point（加在右键的位置）。标题行始终写整个仪器。
- **Heat flow arrow 的三项**（Arrow Style、Arrow Density、Arrow Size）收进一个 Arrows 子菜单，和 Heat flux sensor 的 Arrows 同名同位。
- **Rename 所有仪器都有**：传感器现在只能进 Settings 改名。
- **Settings 只放参数，只在有可设参数时出现**。读数的选择不在里面（§4.5）。用户定过只留在右键菜单的项（Heat flux 的 Measuring Area 和 Arrows）不进 Settings。
- **多选时**：标题行写 "3 selected"，下面只有 Delete 3 items。P3 之后传感器可以和温度计、线、注释一起多选。
- **画面空白处的右键菜单不变**：它的 Add 子菜单仍只有四种基础仪器和 Annotation，传感器从工具栏和 More 进（新入口不进播放器右键菜单）。

Type 的规则：同一个 `typeGroup` 里的仪器可以原地互换。位置、形状、名字、颜色、填过的参数保留。标签回到新类型的默认读数；图上打开的读数里，和新类型同义的保留，其余回到默认（§4.5）。

| typeGroup | 成员 | 哪一期 |
|---|---|---|
| region | Area、Distribution、Isotherm area、Hot-spot、Calorimeter、Heat loss | 已有 |
| line | Gradient ruler、Front、Edge、Width | P2 |
| pair | Differential thermometer（只有 A、B 两个探针时）、Emissivity | P2 |
| region（跨存储） | 加入带测温区的 Thermometer | P5 |
| point（跨存储） | 点 Thermometer、Rate | P5 |

跨存储的转换实际是"在原位删一个、建一个"：标签换编号系列（T ↔ S）。曲线仍在同一张时间图里（§4.4），温度读数留在公共温度轴上。

### 4.4 图表

现在哪张图画哪些仪器，是按仪器存在哪里定的：T(t) 画温度计，T(r) 画 thermoruler，T(θ) 画 thermoprotractor，Sensor log 画 `sensors`。改成按**读数的类型**定：图表按横轴分，任何仪器只要有这种读数就能进。

| 图表 | 横轴 | 现在收 | 改成 |
|---|---|---|---|
| T(t) | 时间 | 温度计；Show 菜单勾选后加 thermoruler、thermoprotractor 的平均 | 和 Sensor log 并成一张时间图，见下面"时间图" |
| Sensor log | 时间 | `sensors` 里勾选的读数，单独一张图 | 不再是单独的图，并入 T(t) |
| T(r) | 沿线位置 | thermoruler（直和折） | 加上 Gradient ruler、Front、Edge、Width：画它们线下的温度曲线，并在曲线上标出它读到的东西（拟合的斜线、前沿位置、边缘位置、半高宽） |
| T(θ) | 角度 | thermoprotractor | 加上 Ring sensor：画环上一圈的温度，标出最热和最冷 |
| T(ρ) | 半径 | thermoprotractor | 不变 |
| N(T) | 温度 | 整帧 | 不变（以后可选：只统计某个面类仪器的区域） |
| Color、Hue | — | 温度计 | 不变 |
| 读数表（照片集，没有时钟） | — | Sensor log 在照片集上的样子，只列 `sensors` | 单独一张表，改名 Readings，列所有仪器在当前照片上的读数 |

各图共同的规则：

- **颜色和标签**：一条曲线用它的仪器的颜色和标签，在哪张图里都一样。
- **高亮**：画面上选中或悬停的仪器，在它出现的每张图里高亮。温度计和线已经如此（`chartEmphasis.ts`），P3 之后传感器走同一套。
- **画哪些读数**：在时间图里每个传感器的表头上开关（§4.5）。

**时间图：T(t) 和 Sensor log 并成一张**（用户 2026-12-17 采纳）。

理由：

- 两张图横轴都是时间，区别只是画的是不是 `sensors` 里的东西，是按存储分出来的。
- 分开时，传感器的温度读数要在两张图里各画一遍；Sensor log 没打开时，T(t) 里传感器的读数没有地方开关。
- Sensor log 没有 T(t) 的曲线拟合和 film / real / clock 三档时间轴。
- 图表格子有上限（`MAX_VISIBLE_CHARTS`），合并后少占一格。

```
┌ T(t) ───────────────────────────────┐
│ 温度：T1 T2 T3、S2 的平均、S4 的热点   │  公共温度轴
├─────────────────────────────────────┤
│ S1 Rate sensor       dT/dt  T       │  每个传感器一行表头，
│ ～～～～～～～～～～～～～～～～～～～  │  下面是它自己的条带
├─────────────────────────────────────┤
│ S2 Area sensor       T̄  σ  Max  Min │  只开了温度读数：只有表头
├─────────────────────────────────────┤
│ S3 Front sensor      x  v           │
│ ～～～～～～～～～～～～～～～～～～～  │
└─────────────────── 时间（共用）──────┘
```

- **公共温度轴**：温度计（Show 菜单的 thermometers / rulers / protractors 三项照旧），加上每个传感器打开的温度类读数（平均、最高、最低、热点温度、A 的温度等，`quantity` 为 `temp`）。原先打算加的 Show › Sensors 不需要了。
- **表头**：每个传感器在温度区下面有一行，写名字、类型和读数的 chip（§4.5）。
- **条带**：打开了非温度读数（ΔT、dT/dt、位置、速度、热流等）的传感器，表头下面画它自己的条带；单位不同的读数再分一条（现状）。只开了温度读数或全关的，只有表头这一行。
- **不同仪器不共用条带的轴**（用户 2026-12-15：ΔT 在差分温度计、Ring、Edge 上不是同一个东西）。
- **时间轴、播放线、film / real / clock 三档**都用 T(t) 的，条带跟着。
- **曲线拟合**向条带里的读数开放（比如前沿位置对 √t），合并之后单独一步做。
- **温度计不进条带**。要看它的 dT/dt，用 P5 的 Type 转成 Rate sensor。
- **CSV** 一份：温度计的曲线，加所有传感器的全部读数。
- **没有传感器的录像**，T(t) 和现在完全一样。
- **照片集**没有时钟，T(t) 本来就不提供。Sensor log 在那里的读数表单独留下，Charts 标签里的 chip 从 "Sensors log" 改成 "Readings"；录像上这个 chip 去掉。
- **名字**：合并后的图仍叫 T(t)，界面上不再有 "Sensor log"。Charles 要的 data logger 就是这张图加它的 CSV。

已知的重叠，这次不处理：T(r) 的梯度工具用 thermoruler 自己的 `lengthCm`，Gradient ruler 用画面的 Length scale，是两套长度标定。

### 4.5 读数：标签显示哪个、图上画哪些

用户 2026-12-17 采纳。

原则：**仪器总是读出它的全部读数；看哪个，由显示它的地方决定。** Settings 只放输入（阈值、导热系数这些参数），不放输出。

下面说的"表头"和"chip"，P4 之前在 Sensor log 里，P4 合并之后在时间图里（§4.4）。

现在一份清单（`VirtualSensor.log`）同时决定两件事：图上画哪些，标签显示哪个（清单里按登记顺序的第一个）。入口有两个，行为不同：Settings 的 Readings 复选框能多选，Sensor log 表头的 chip 点一下是"只画它"。后果：

- 在图上点 chip 会改掉画面上的标签。
- 标签不能单独选。Area sensor 想让标签显示 Max、图上画 Mean 和 Max，做不到。
- 多选只能进 Settings 弹窗。
- 靠特例维持：差分温度计没有清单；清单至少留一个；换 Type 清空清单。

改成两个互不影响的选择：

| 问题 | 选法 | 在哪里选 | 默认 |
|---|---|---|---|
| 标签显示哪个读数 | 单选 | 仪器右键菜单 `Reading ▸` | 登记表里的第一个读数，即该仪器以之命名的量 |
| 图上画哪些读数 | 多选 | 时间图里每个传感器表头的 chip | 和现在一样：第一个读数；差分温度计是各探针的差值 |
| CSV、照片集的读数表 | 不选 | — | 全部读数（现状） |

规则：

- **`Reading ▸`**：在 Type 下面。每行写读数的符号、名称和当前值，所以它也是在画面上看全部读数的地方。选完菜单不关。
- **读不出的读数**（缺 Length scale、缺导热系数、照片集没有时钟）在菜单和 chip 上都灰掉并写原因。缺 Length scale 的那一行点了就加一个（Settings 里现有的做法搬过来）。
- **没有 `Reading ▸` 的仪器**：只有一个读数的（Emissivity sensor、四种基础仪器），以及差分温度计，它的每个探针各自写自己的读数。
- **chip 是开关**：点一下画或不画。全关时只剩一行表头，还能再打开；"至少留一个"取消。打开的读数画在哪里由它的类型定：温度类上公共温度轴，其他进这个传感器自己的条带（§4.4）。
- **差分温度计的 chip**：每个探针的差值各一个，加上 A 的温度。
- **Settings 的 Readings 清单删除。**
- **换 Type**：标签回到新类型的默认。图上打开的读数里，和新类型同义的保留，其余回到新类型的默认。
- **同义怎么认**：登记表里读数可带一个 `meaning` 标识，两个类型里标识相同的算同一个读数。不靠 key：现有 key 在不同类型里含义不同（`P` 在 Heat loss 是散出的功率，在 Calorimeter 是吸收的功率；`T` 在 Hot-spot 是热点温度，在另两种是区域平均），而 `log` 里存的就是 key，改 key 等于改数据。现在真正同义的只有面类的区域平均温度（Area 的 `mean`、Heat loss 和 Calorimeter 的 `T`）。

存储：

- **新增可选字段 `VirtualSensor.primary`**（读数的 key）：标签显示哪个。缺省时取 `log` 的第一个，`log` 也缺省就是登记表的第一个，所以存量数据的标签不变。
- **`log` 只管图上画哪些。** 空数组表示一个都不画。现在 `cleanSensor` 会丢掉空数组（等于回到默认），要改成保留。旧代码读到空数组会画默认的那个读数，不会出错。
- **只动 `sensors`。** 温度计和线类不加字段（§5 第 1 条）。

## 5. 兼容规则

存储不动，所以没有迁移，也没有双写。实施时守住这几条：

1. **温度计子文档的字段是封闭集合**，网页保存是整份覆盖，app 的 `probeSync.ts` 也只写这些字段。不往上加新字段。
2. **不认识的条目原样保留。** 读 `sensors` 和 `profileLines` 时，不认识的 `kind` 或形状不画、不读，但写回时带上。改 `cleanSensors` 及其调用方。
3. **新字段一律可选，缺省等于旧行为。** `presentation.sensors` 缺省就是没有；`VirtualSensor.primary` 缺省就是 `log` 的第一个（§4.5）。
4. **不需要登记 `requires`**（app 的 `compat.ts`）：新读法或新形态不会让旧版显示错误的画面，只是看不到。
5. **跨存储的 Type 转换**之后旧版 app 看不到该仪器，这是固有的；转换时提示一句。
6. **读数不能变。** 合并取样代码之前，先把现有读数锁进基准测试（P0）。
7. 真要合并存储，等旧版 app 被服务端的最低版本要求淘汰之后另起方案。
8. **`ExperimentGraphOption.sensorLog`（17）不删、不改号。** 已保存的图表选项（`graphsOptions`、叠在播放器上的 `chartSettings.onPlayer`、`presentation` 里的那份）里有 17 的：录像上读入时当作打开 T(t)，照片集上是 Readings 表。不迁移。

## 6. 分期

每一期独立可提交、可上线，都不改数据。

| 期 | 内容 | 用户看得到的变化 |
|---|---|---|
| P0（已完成） | 基准测试：现有 20 种仪器在固定帧上的每个读数；改动前每种仪器的画面截图 | 无 |
| P1（已完成） | 登记表（核心）、适配层、不认识的条目保留、`regionTypes` 搬进核心 | 无 |
| P2（已完成） | 界面：工具栏三段加 Area、More 弹窗、菜单标题行、line 和 pair 两组的 Type、读数的选择（§4.5） | 有 |
| P3（已完成） | 上层合一：传感器进 `frameSelection`（混合多选、Delete 键）、撤销 / 重做、开场快照、AI 读取 | 有 |
| P4（已完成） | 图表：T(t) 和 Sensor log 并成一张时间图；每张图向所有有对应读数的仪器开放（§4.4） | 有 |
| P5（已完成） | 跨存储的 Type：带测温区的温度计 ↔ 面类，点温度计 ↔ Rate | 有 |
| P6（已完成） | 核心算术分层：读法函数、换算、声明式时间算子；传感器的取样收到两个接口后面 | 无 |

各期要点：

- **P0**：用例放 `src/measure/`，仿 `virtualSensors.test.ts`。覆盖温度计的三种测温区、thermoruler（直和折）、protractor（单圈和多圈）、heat flow arrow、16 种传感器的每个读数，以及靠多帧才有的读数。带一条自检：哪种仪器或哪个读数没有基准，测试报错。做完后故意改一行算术，确认测试变红再改回。基准锁的是"现在读出多少"，不是"读得对不对"；数值能手算的已知答案用例在现有的 `virtualSensors.test.ts` 和 `lineProfile.test.ts` 里。基准只管数字，所以另外在改动前给每种仪器截图存档，P1 之后逐张对比。
- **P0 已完成（2026-12-17，未提交）**：
  - 基准测试 `src/measure/instrumentBaseline.test.ts`，数值在同目录的 `instrumentBaseline.golden.json`。一段合成录像（9 帧：移动并升温的热点、斜坡背景、上移的暖带边缘、噪声，其中一帧有一块无读数的像素），上面放 8 个温度计、9 条线、27 个传感器，共约 3900 个数。随 `npm test` 跑。
  - 读数有意要变时：`UPDATE_BASELINE=1 npm test` 重写数值文件，提交前看它的 diff，每一行都是一个用户会看到变化的读数。
  - 截图脚本和图在 `instrument-shots.local/`（被 `*.local` 忽略，不进仓库）：`shots.mjs` 在 3010 的 dev server 上打开一段公开的录像、一段视频、一组照片，逐个放上仪器截图（未选中和选中各一张，另加一张多个仪器加图表的整页），`compare.mjs` 逐张比较两次运行。改动前的一套在 `before/`（225 张；同一份代码连拍两遍，224 张逐字节相同，另一张每个通道最多差 1/255）。P1 之后跑 `node instrument-shots.local/shots.mjs after`，再跑 `node instrument-shots.local/compare.mjs before after`。
- **P1**：登记表在 app 仓库写，同步过来。还 CLAUDE.md 里记的那笔账：`REGION_KINDS`、`isRegionKind`、`regionTypeName`、`asRegionType` 及测试搬进核心，类型的菜单名成为登记表的字段，网站的 `regionTypes.ts` 删除。
- **P1 已完成（2026-12-17）**：
  - 登记表：app 的 `src/lib/instruments.ts`（同步到 `src/measure/core/instruments.ts`），`INSTRUMENT_SPECS` 20 行，传感器的行从 `SENSOR_SPECS` 读出，另加形态、读法、换算三列；`INSTRUMENT_KINDS` 按 Points / Lines / Areas 排。
  - Type 进核心：`SensorSpec.typeName`、`typeGroup`，`sensorTypes`、`asSensorType`（原 `asRegionType`）、`sensorTypeName`；网站的 `regionTypes.ts` 已删，测试并入 `src/measure/instruments.test.ts`。
  - 适配层：`src/pages/experimentAnalyzer/instruments/instruments.ts`。`listInstruments` 把三处合成一个列表（每项带种类、标签、颜色、登记表的行和存储里的原样），`renameInstrument`、`removeInstrument` 按存储分发到原有的 action。传感器清空名字时回到 S 编号（`renameSensor`）。
  - 不认识的条目：`unknownSensors`、`sensorsToKeep`（核心）。网站写 `sensors` 的四处（store 的 `write`、owner 的保存、两处复制）都带上不认识的种类，排在认识的后面。`profileLines` 上不认识的字段经 `unknownLineFields` 原样写回；带不认识形状的线仍按两端之间的线段画（这是 app 定的退路），没有改成"不画"。
  - 验收：`npm test` 1087 项全过，`tsc -b` 仍是原有的 2 条，`vite build` 通过。截图 225 张和 P0 的逐张对比：224 张逐字节相同，另一张（录像上选中的椭圆温度计）有 2 个像素差 4/255，和 P0 自己连拍两遍时的抖动同类。
- **P2**：读数的选择单独一个提交。核心（app 仓库改，再同步）：`primary` 字段、读数的 `meaning`、`cleanSensor` 保留空的 `log`、Type 转换按 `meaning` 保留读数。网站：菜单加 `Reading ▸`，`sensorLogPlot.tsx` 的 chip 从"只画它"改成开关，`sensorSettings.tsx` 删 Readings 清单，`sensorReadings.ts` 的 `labelChannel` 改读 `primary`。
- **P2 已完成（2026-12-17）**：
  - 核心（app `321e074`、`dfd42e8`）：`primary`、读数的 `meaning`、`cleanSensor` 保留空的 `log`、`withPrimary` / `withLogged` / `primaryChannel`；`typeGroup` 加 `line`（gradient、front、edge、width）和 `pair`（delta、emissivity；带额外探针的差分温度计不给 Type）；`shapeSensorRing` 让 Ring 在圆和椭圆之间切换；Isotherm area 的面积没有标尺时读 px²，不再标成"等标尺"。
  - 菜单：`instruments/instrumentMenu.tsx` 按 §4.3 的五段拼菜单，温度计、线、传感器三种菜单都由它拼；多选是 "N selected" 加一个 Delete。传感器菜单加 Type、Reading（每个读数后面带当前值；等标尺或等录像的读数置灰，底部给 "Add a length scale"）、形状、Rename。
  - 读数：标签显示哪个由菜单的 Reading 定（`primary`），图上画哪些由图里每个传感器表头上的 chip 开关（`log`，可以全关），两者互不影响。表头和条带抽成 `sensors/sensorRows.tsx`，P4 挂到 T(t) 下面时原样用。
  - Settings 只剩参数：Name、Type、Shape、Points、Readings 都搬进了菜单。没有参数的种类（delta、area、spread、rate、ring）没有 Settings，菜单里不出现这一项，双击也不开窗。
  - 工具栏：弹出条分三段（细线隔开），加 Area（放一个 area 传感器，再用菜单的 Type 转成其他面类）。图标搬到 `instruments/instrumentIcons.tsx`，工具栏和目录共用。
  - More 弹窗：`sensorLibrary.tsx` 改成全部仪器的目录，按 Points / Lines / Areas 分组，顶部 All / Points / Lines / Areas 筛选；四种基础仪器各有卡片（Thermoruler 的卡片进入画线状态）；Length scale 是顶部一行（没有时给 Add，有了显示 1 px 合多少 cm 和 Show）；卡片留缩略图、名字、读数符号、一句 what，use 在悬停提示里；两个标记 Recording、Length scale；照片集上 Rate 和 Calorimeter 置灰。
  - 和原方案不同的地方：没有参数的种类不给 Settings（原方案每种都有）；注释自己的菜单仍写 "Delete N selected items"。
  - 验收：`npm test` 1096 项全过，`tsc -b`、lint 仍是原有基线，`vite build` 通过；无头 Chrome 在录像、视频、照片集上逐个打开了菜单和子菜单、Settings、图里的 chip、工具栏弹出条和目录（脚本 `instrument-shots.local/menus.mjs`、`catalog.mjs`）。
  - 留给 P3：从目录或工具栏放一个温度计或线之后，之前选中的传感器仍是选中的（两套选择还没合一）。
- **P3**：四项各一个提交。`frameSelection` 加 `sensors`，`useSensorUi.selectedId` 删除；`AnalysisEditSnapshot` 加 `sensors`；`Presentation` 加可选的 `sensors`；AI 一项要动 `labProjects/cloudTake.ts` 和 app 的提示词，可以单独排后。
- **P3 已完成（2026-12-17）**，四项各一个提交：
  - 选中：`FrameSelection` 加 `sensors`，`useSensorUi.selectedId` 删除。传感器和温度计、线、注释一起 Shift / Ctrl / ⌘ 多选；多选时右键任何一个都是 "N selected"；Delete 键和菜单一次删掉全部，确认框写清各有几个。传感器层自己的"点别处取消选中"和 Delete 处理删掉，改用 `frameItemSelection.ts` 的那一套。Escape 取消选中（原来只对传感器有效，现在对所有仪器有效；菜单开着时只关菜单）。播放器空白处右键菜单的 Clear 和 Hide 两个子菜单里多一行 All sensors，Clear all 和 Hide all 也带上传感器（方案里没写；不加的话 "Hide all" 之后传感器还留在画面上）。
  - 撤销：`AnalysisEditSnapshot` 加 `sensors`（文档里的原样，不认识的种类跟着走）。拖动、改 Type、改参数、开关读数、删除（单个或和别的仪器一起）都是一步。没有传感器的录像签名不变。
  - 开场快照：`Presentation.sensors`（可选）。Set as thumbnail 时钉住；访客打开看到钉住的那份，访客另存的副本也从它开始。之前钉的快照没有这个字段，仍显示实验当前的传感器（旧行为）。
  - AI 读取：overview 多一个 `virtualSensors`（`src/labProjects/virtualSensorReadings.ts`）：每个传感器的标签、仪器名、测什么、在哪、参数、每个读数（符号、含义、单位；照片上是值，照片集上每张一个值，录像上是起点 / 终点 / 最小 / 最大，图上打开的读数另给曲线）。按分析页图表的抽样帧读（`LINEPLOT_POINTS_RECORDING`），所以 dT/dt 这类跨帧读数和用户在图上看到的一致。给 AI 的图上也标出传感器的位置和标签。分析页的 Ask AI / AI Report、Experiments 页、Lab Assistant 的 `read_experiment_data` 都走这一份。
  - 和原方案不同：**没有改 app 的提示词**。提示词由 app 的测试按行数锁定（"网站端只改四行"），而且 app 没有这些仪器；改成在 overview 里带一句 `virtualSensorsNote` 说明这个列表是什么。所以这一项也只需要 hosting，不需要部署任何 functions。
  - 验收：`select.mjs`、`undo.mjs`、`ai-read.mjs`（都在 `instrument-shots.local/`）在 3010 上实测通过；`virtualSensorReadings.test.ts` 6 项。开场快照这一项没有实测（要 owner 登录才能钉），只过了类型检查。
- **P4**：一张图一个提交，顺序：时间图合并、Readings 表、T(r)、T(θ)、条带读数的曲线拟合。时间图合并是这一期最重的一项：`sensorLogPlot.tsx` 的表头和条带挂到 `linePlot.tsx` 下面，改用它的时间轴和播放线；传感器的温度读数进它的公共轴；CSV 合成一份；`chartManager.tsx`、`chartToggles.tsx`、`playerChartOverlay.tsx` 里录像上不再有单独的 Sensor log；Lab Assistant 的图表清单（`aiChat/agentTools.ts`）跟着改。动手前先读 `linePlot.tsx`（1400 多行）定挂接方式。T(r) 和 T(θ) 要画传感器取到的那条曲线，核心里的 `lineSamples` 和环上的取样现在没有导出，先在 app 仓库导出再同步。
- **P4 已完成（2026-12-17）**，四个提交（网站 `fa354f5`、`afa8a39`、`badb773`、`0cdf4ba`；核心 app `67a37ed`）：
  - 时间图：`sensorLogPlot.tsx` 删除。传感器的表头和条带（`sensors/sensorRows.tsx`）挂在 `linePlot.tsx` 的温度区下面：打开的温度类读数（`quantity === 'temp'`）画在公共温度轴上，用传感器的颜色，同一个传感器的几个读数用虚线样式区分；其余读数画在它自己的条带里。条带用 T(t) 的时间轴（film / real / clock 三档）和播放线，悬停两边联动，按一下条带跳到那一帧。有条带时时间轴画在最底下一行，不随条带滚动。没有传感器的录像 T(t) 不变。
  - CSV 一份：温度计和线的曲线，后面是每个传感器的全部读数（列名如 `S1 Area sensor: T̄ (°C)`）。
  - 17 号图：`utils/chartOptions.ts` 的 `chartSetupAsRead` 在读入实验时把 `graphsOptions` 和 `chartSettings.onPlayer` 里的 17 当作 T(t)（去重）；照片集上不动，17 在那里是 Readings 表。只改读入的那份，不写回。
  - Readings 表（照片集）：`instruments/readingsTable.tsx` 加 `instrumentReadings.ts`，列出所有仪器在当前照片上的读数：温度计、thermoruler 的平均、protractor 每一圈的平均、heat flow arrow 的温差 / 方向 / 平均、传感器不需要时钟的每个读数。点一行选中仪器（Shift / Ctrl 多选），有 CSV。Charts 标签的 chip 在照片集上叫 Readings，录像上没有这一项。
  - T(r) 和 T(θ)：核心新导出 `sensorProfile(sensor, frame)`，给出线下（或环上一圈）的温度曲线和传感器在上面读到的东西；`readSensor` 改用同一组查找函数，基准测试没有读数变化。T(r) 画 Gradient ruler、Front、Edge、Width 线下的曲线，标出拟合的斜线、前沿位置和它的温度、边缘位置和两侧的平台、半高宽；T(θ) 画 Ring 一圈的温度，标出最热、最冷和平均。图上方的色键多出这些传感器。
  - 曲线拟合：T(t) 的拟合工具打开时，条带里的每个读数用同一个时间窗、同一个模型拟合，虚线画在条带里，结果列在图下方的读数条里，用读数自己的单位（如 `px/√s`、`px²/s`）。在条带上拖动也能选时间窗，选中的窗在每条带里都标出来。拟合曲线只画到这个读数有值的范围（前沿在窗口中途才出现时，之前不画）。拟合曲线的绘制从 `linePlot.tsx` 抽到 `charts/fitCurves.tsx`，温度区和条带共用。
  - 和原方案不同：T(r) 和 T(θ) 是一个提交（两张图是同一个组件 `profilePlot.tsx`）；Lab Assistant 的图表清单（`agentTools.ts` 的 `CHART_BY_NAME`）本来就没有 Sensor log，不用改；时间轴在有条带时挪到最底下一行（原方案没写）。
  - 没做的：T(r) 的 Traces、梯度工具、"整段录像的 Y 范围"仍只对 thermoruler；传感器的曲线悬停时画面上不画对应的位置点；叠在播放器上的 T(r) / T(θ) 里传感器曲线没有图例；图表格子很矮时条带区滚动（滚动条隐藏以保持对齐），最大化后全部可见。
  - 验收：`npm test` 1127 项全过，`tsc -b`、lint 仍是原有基线，`vite build` 通过；无头 Chrome 在录像和视频上实测了时间图（脚本 `timechart.mjs`、`timecsv.mjs`、`fit.mjs`），在照片集上实测了 Readings 表（`readings.mjs`），在录像上实测了 T(r) / T(θ)（`profiles.mjs`）。存量实验里保存的 17 只过了单元测试（`chartOptions.test.ts`），没有在真实录像上验证。
- **P5**：温度计转出去要删子文档、改 `thermometersId`，转回来反之；撤销要能整步退回。
- **P5 已完成（2026-12-17）**（网站 `7c60989`，核心 app `6a18a54`）：
  - 核心（`instruments.ts`）：`thermometerTypes(area)`（点 → Rate；矩形或椭圆 → 面类 6 种）、`becomesThermometer(kind)`、`sensorOfThermometer(spot, kind, frame)`、`thermometerOfSensor(sensor)`。只管谁能变成谁、形状怎么对应；两处存储的增删由调用方做。
  - 网站：`instruments/instrumentType.ts`。`instrumentTypes(instrument)` 给出 Type 菜单的清单（Thermometer 排第一，后面是传感器，按目录的顺序）；`turnInto` 做转换；`pickType` 是菜单用的那一层（转换加提示）。Type 子菜单由 `instrumentMenu.tsx` 的 `typeItem` 统一生成，温度计和传感器的菜单都用它。
  - 转换规则：位置和形状不变（温度计的测温区 ↔ 传感器的矩形 / 椭圆；超出画面的部分裁掉）；颜色不变；用户起过名字的保留名字，只有编号的换成另一系列的下一个空号（T3 → S1，S2 → T1）。温度计转成传感器后，原来的温度读数仍画在 T(t) 的公共温度轴上（Rate 的 T、Heat loss 和 Calorimeter 的区域平均；Area 的默认读数本来就是平均）。带阈值的类型（Isotherm area）用当前帧给一个初始阈值。
  - 转回温度计时传感器的参数（阈值、质量等）、标签读数和图上的读数选择不保留：温度计的文档不加字段（§5 第 1 条）。Ctrl+Z 可以整步退回。
  - 跨存储的转换之后菜单关闭（原菜单属于已经不存在的那个条目），新仪器处于选中状态，顶部提示一句现在是什么、叫什么；温度计转成传感器时另加一句 app 目前不显示虚拟传感器。同组内的转换（面类之间等）和以前一样，菜单不关。
  - 传感器已满 12 个时温度计不能转成传感器，提示画面已满，温度计保留。
  - 撤销：两处存储的改动落在撤销记录的同一步里（记录本来就按 300 ms 合并），撤销 / 重做各一步。
  - 验收：`instrumentType.test.ts` 8 项、`src/measure/instruments.test.ts` 新增 6 项；无头 Chrome 在录像、视频、照片集上实测（`instrument-shots.local/type.mjs`）：点温度计 → Rate → 撤销 → 重做 → 转回；椭圆温度计 → Heat loss → Isotherm area → 转回，位置、形状、颜色、编号都对。
- **P6**：只在 P0 的基准全绿的前提下做。做完后新增一种读法是一个函数加一行登记。
- **P6 已完成（2026-12-17）**（网站 `eabf098`，核心 app `a2aa830`）。只改了核心的 `virtualSensors.ts` 和 `instruments.ts`，网站侧除同步过来的这两个文件外只加了测试。
  - 以前：`readSensor` 是一个按 16 种传感器分支的 switch，每个分支自己遍历像素；`sensorSeries` 是另一个 switch，管需要时钟的读数。
  - 现在分四层，每层不知道下一层：
    - **取样**。面类给出一组像素（`SpotPixels`，`spotPixels(frame, sensor)`：矩形 / 椭圆区域，或 Heat flux 圆环内的圆盘 / 矩形）；线类给出沿线按顺序的温度（`PathSamples`，`pathSamples(frame, sensor)`：线段，或环上一圈）；探针给出一个点或它的测温区的平均（`readProbe`，没动）。读法函数只拿样本，不问形状是什么：§7 "取样接口收一组像素，不收矩形" 在这里落实，将来加掩膜是加一个取样函数。
    - **读法**。每种 `ReadingKind` 一个函数，登记在 `READINGS`：temperature、stats、distribution、isotherm、hotSpot、flow、gradient、front、edge、width、extremes、difference、emissivity（Scale 是 none，不读温度）。
    - **换算**。物理定律，登记在 `CONVERSIONS`：conduction（q = k·|∇T|，Gradient ruler 和 Heat flux 原来各写一遍，现在是一处）、heatLoss、calorimeter（给出 m·c 这个系数）。
    - **时间**。需要时钟的读数在自己的通道上写明由什么算出来：`SensorChannel.derive = { op: 'ddt' | 'sinceStart', of, converted? }`。`ddt` 是变化率，`of` 给几个读数时是它们合起来的速率（热点的速度由 x、y 算出，没有正负号）；`sinceStart` 是相对第一个有读数的帧的变化；`converted` 表示再乘上这种传感器的换算系数（量热计的 Q 和 P）。`sensorSeries` 按这个声明算，不再有 switch。
  - 哪种传感器用哪个读法、哪个换算，现在写在 `SENSOR_SPECS`（`reading`、`conversion`），算术就是按这张表查的；`INSTRUMENT_SPECS` 从那里读，`instruments.ts` 里原来那份对照表只剩形状（`shapeClass`、`forms`）。`ReadingKind`、`ConversionKind` 两个类型挪到 `virtualSensors.ts`，`instruments.ts` 照旧导出。
  - **以后加东西怎么加**：新读法 = `READINGS` 里一个函数 + `SENSOR_SPECS` 里一行；新形状 = 一个取样函数，同类的读法都能读它；需要时钟的新读数 = 通道上一行 `derive`；新定律 = `CONVERSIONS` 里一项。新种类的外观仍然要在 `sensorMarker.tsx` 里画。
  - **没有合并的取样，以及原因**：温度计自己的区域取样（app 的 `regionSample.ts`，和原生读取逐位一致）、线类基础仪器的取样（`probeShapes.ts` 加 `utils/lineProfile.ts`）没有并进来。它们和传感器的取样在边界像素的取舍、点读数的邻域上算法不同，并成一套会让温度计或传感器的读数变化，违反这一期的前提。所以原计划的"两套取样合一"做到的是：传感器内部原来分散在各个分支里的遍历（区域、圆盘、线段、圆环）收到了两个接口后面；温度计 / thermoruler 和传感器之间仍是各自的取样。要统一得另开一期，接受读数变化并重钉基准。
  - 没有读数变化，三重核对：`instrumentBaseline.test.ts` 不重钉直接通过；新旧两份算术在 6000 个随机传感器（各种类、各种形状和参数、有缺测像素的帧、1–7 帧）上逐位比较 `readSensor`、`sensorSeries`、`sensorProfile`、`defaultThreshold`，全部相同（一次性脚本 `instrument-shots.local/p6/diff.test.ts`）；无头 Chrome 用旧算术和新算术各拍一遍三种播放器上的全部仪器（`shots.mjs`，225 张），223 张逐字节相同，另 2 张是 thermoruler 选中态的抗锯齿差别（每通道最多差 1，和传感器无关）。
  - 验收：`npm test` 1148 项全过（新增 7 项：一帧给出且只给出不需要时钟的读数；需要时钟的读数都由一帧能给的读数算出；同一个定律用在两种读法上、同一个读法用在两个定律下；速度没有正负号而变化率有；登记表里每种传感器的读法和换算），`tsc -b`、lint 仍是原有基线，`vite build` 通过。app 侧 `tsc --noEmit` 通过。
- **计划外的一期：Area 和 Rate 并进温度计（2026-12-18，用户定："都合并，Area 和 Rate 都并进温度计"）**。仪器从 20 种变成 18 种（4 种基础 + 14 种传感器）。下面写的凡是和 §2–§5、§9 第 5 条不一致的，以这里为准。
  - **为什么**：Area sensor 读的是区域的平均、σ、最热、最冷，Rate sensor 读的是一个点的 dT/dt 和 T。带测温区的温度计读的就是同一个区域的平均，点温度计读的就是同一个点的 T。同一个位置放两种仪器、再靠 Type 互转，是把一种仪器的几个读数拆成了两种仪器。
  - **模型**：温度计的读数是 T（点的温度，或测温区的平均）、dT/dt，带测温区时再加 σ、Tmax、Tmin。算术在核心里：`virtualSensors.ts` 把温度计当作一种 `kind: 'thermometer'` 来读（`SENSOR_SPECS.thermometer`、`READINGS.thermometer`），但它**不是**一种能存进 `sensors` 的传感器（不在 `SENSOR_KINDS` 里，`isSensorKind` 为假，`cleanSensors` 会丢掉）。T 用的是 app 温度计自己的取样（`regionAverageCelsius`），σ / Tmax / Tmin 在同一批像素上算。
  - **存储**：温度计仍在 `thermometers` 子集合。文档多两个**可选**字段：`primary`（标签显示哪个读数）、`log`（图上画哪些）。两个都没有 = 只显示温度，所以没用过新读数的温度计文档一个字节都不变，旧版 app 和现在的 app 看到的还是一支普通温度计（§5 第 1 条"温度计文档不加字段"放宽到这两个可选字段）。读写走 `instruments/thermometerReadings.ts`（`thermometerSensor` 把温度计临时变成一个传感器对象交给现有的行、条带、拟合、CSV、菜单；这个对象不保存）。
  - **界面规则**：
    - 温度计的 T 永远在 T(t) 上，不能关（它那一行里的 T 钮不是开关）。
    - 温度计只有在显示了 T 以外的读数时，才在 T(t) 下面有自己的一行；只显示温度的温度计和以前一样只是一条曲线。
    - 右键菜单新增 Reading：列出全部读数和当前帧的值，选哪个标签就显示哪个；选 T 以外的读数同时把它画到图上（否则没有行，没处打开）。照片集没有时钟，dT/dt 置灰；点温度计在照片集上没有 Reading。
    - Tmax / Tmin 是温度，画在公共轴上（虚线 / 点线，和 T 同色）；σ 和 dT/dt 画在这支温度计自己的条带里。显示 Tmax / Tmin 时，测温区里画出最热点（红）和最冷点（蓝）。
    - 点温度计不再有 Type（原来唯一的选项是 Rate）；带测温区的温度计的 Type 是 Thermometer + 5 种面类传感器。
    - 工具栏的 Area 键保留，放下的是带矩形测温区的温度计。More 弹窗里没有 Rate 卡片；Areas 一组里保留一张 Area 卡片，放下的同样是带矩形测温区的温度计（温度计因此有两张卡片：Points 里的 Thermometer、Areas 里的 Area）。
    - 照片集的 Readings 表：带测温区的温度计多出 σ、Tmax、Tmin 三行。
    - AI：显示了更多读数的温度计在 overview 的 `virtualSensors` 里再列一次（同一个标签，只列 T 以外的读数；T 仍在 `sensors` 里），`virtualSensorsNote` 加了一句说明。
  - **旧数据**：`sensors` 里存着的 `rate` / `area` 条目（`RETIRED_SENSOR_KINDS`）在读入时变成温度计：位置、形状、名字、颜色、标签读数、图上读数都保留，id 沿用（所以不会重复转换）；只是编号的名字（S2）换成下一个空的 T 编号，颜色被别的温度计占了就换下一个空的。owner 打开录像时一次写回（温度计文档和去掉这些条目的 `sensors` 在同一个 batch 里，不改 `updatedAt`）；访客、副本、AI 读取只在内存里这样读。转换逻辑：核心的 `retiredSensors`，网站的 `utils/thermometerSpot.ts`。虚拟传感器到这一天为止没有部署过，所以受影响的只有开发环境里建过这两种传感器的录像。
  - **读数变了的地方（已重钉基准，逐项看过）**：
    - **带测温区的温度计的平均值**。网站原来在测温区里取 7×7 个采样点求平均，app 一直是区域内每个像素求平均；现在网站改用 app 的算法（`utils/temperatureReader.ts` 调核心的 `regionAverageCelsius`）。不改的话标签上的 T 和 σ / Tmax / Tmin / dT/dt 就不是在同一批像素上算的。基准录像（一个很陡的热点）上差 0.01–0.96 °C，温度平缓的画面差得小。另外原来的 7×7 采样会把无读数的像素（−273.15 °C）算进平均，现在和 app 一样跳过。点温度计不变。
    - **dT/dt**。原 Rate sensor 的 T 是 3×3 像素的平均，点温度计是 1 个像素，所以同一个点的 dT/dt 噪声略大（基准上差约 0.02–0.03 °C/s）。要平滑一些就给温度计一个小测温区。
    - **原 Area sensor 转成的温度计**。温度计的测温区按 app 的规则取整，比面类传感器的框每边可能多一行 / 一列像素，平均值有极小的差别。
  - 没做的：P6 那条"温度计的取样和传感器的取样不合并"没有变——温度计仍用它自己的取样，只是现在网站和 app 用的是同一个。app 的界面没有动。
  - 验收：`npm test` 1172 项全过（新增 / 改写：核心里温度计的读数、`thermometerAsSensor` / `thermometerPicks` / `showsMoreThanTemperature`、旧条目的转换、`utils/thermometerSpot.test.ts`、`thermometerReadings.test.ts`；基准多一节 `thermometerReadings`，少了 rate / area 三个传感器，其余传感器、线、录像本身逐位未变）；`tsc -b`、lint 仍是原有基线；`vite build` 通过；app 侧 `tsc --noEmit` 通过。无头 Chrome 在录像、视频和照片集上实测（`instrument-shots.local/merge.mjs`）：Reading 菜单、标签、行和条带、最热 / 最冷点、Area 键、目录卡片、Readings 表；AI overview 用 `ai-read.mjs` 实测。**没有实测的**：旧 `rate` / `area` 条目在真实文档上的读入和 owner 写回（只有单元测试）、手机宽度。

- **2026-12-20 补记：dT/dt 是一张自己的图。** 合并后每个显示 dT/dt 的温度计在 T(t) 下面各有一条条带，三个温度计就是同一个量的三张小图（用户："应该合并到一个图中"，"rate 图应该也显示在图表区最上方的标签中和时间并排显示"）。现在 dT/dt 是图表区的一张图（`charts/ratePlot.tsx`，`ExperimentGraphOption.rate` = 18，chip 紧跟 T(t)），所有温度计各一条曲线、共用一条纵轴；数值仍是核心里温度计的 `rate` 读数，和标签读的是同一份 log。温度计的 Reading 菜单里 dT/dt 还在（标签可以显示它，用户定），选它会打开这张图；它不再是 T(t) 行里的读数，旧的 `log` 里带 `rate` 的读时忽略、下次写回时去掉。核心文件没有改。

- **计划外的又一期：条带变成图表、五种传感器不再可选、线类仪器有了自己的读数（2026-12-20，用户先用"草稿"逐条试，再说"定稿，就按照当前做"）**。仪器仍是 18 种，其中可以放下 / 可以在 Type 里选的是 13 种（4 种基础 + 9 种传感器）。下面写的凡是和 §2–§5、§8、§9 以及上面两条不一致的，以这里为准。
  - **为什么**：T(t) 下面每个传感器一行、每个读数一条小条带，传感器一多就是一长串看不清的小图（用户："不需要再显示小图表了，所有图表的标签都放到最上方，按照整个大图的方式显示"）。同时有几种传感器读的东西和基础仪器是同一回事：Gradient ruler 和温度尺、Ring 和量角器、Heat flux 和热流箭头、Distribution 和带测温区的温度计、Edge 和 Front。
  - **模型（核心，app 仓库改、再同步）**：
    - `SensorSpec` 多两个可选项：`readBy`（它的读数现在由哪种基础仪器来读）和 `variantOf`（它是哪种传感器的另一种工作方式）。带其中一个的就不再可选：`isOfferedKind` 为假的是 `gradient`（readBy ruler）、`ring`（protractor）、`flux`（heatFlow）、`spread`（thermometer）、`edge`（variantOf front）。配套：`listedKind`、`kindVariants`、`offeredTypesOf`（virtualSensors.ts），`isOffered`、`catalogChannels`、`regionTypes(own?)`（instruments.ts）。
    - 温度计多两个读数：`median`（T₅₀）和 `spread`（ΔT₉₀，中间 90% 的范围），和 σ / Tmax / Tmin 在同一批像素上算；`spotDistribution` 把这批像素交给 N(T)。
    - 基础线类仪器在 `INSTRUMENT_SPECS` 里有了自己的读数表：温度尺 `mean, grad`；量角器 `mean, range, hot, max, min`；热流箭头 `drop, grad, dir, mean, q`。
    - 热流箭头和"读一个区域的东西"互转：`heatFlowOfSpot`、`spotOfHeatFlow`。
  - **存储**（都是可选字段，没设就不写；没有迁移）：
    - `ProfileLine.primary`（标签显示哪个读数）、`ProfileLine.k`（热流箭头所在材料的导热系数，W/(m·K)）。只有网站写，app 上传不写也不认。
    - `chartSettings.readings`（开着的读数图表，按 key）、`chartSettings.readingsHidden`（某张图里隐藏的仪器种类）、`chartSettings.ratePer`（dT/dt 按秒 / 分 / 时）、`chartSettings.histogram.source`（N(T) 画整帧还是某支温度计的测温区）。
    - 温度计的 `log` 的含义收窄：只放 T(t) 上除 T 以外还画的温度（范围时是 max、min，分布时是 median）。σ、dT/dt、ΔT₉₀ 不进 `log`；旧文档里带着的，读时忽略、下次写回时去掉。
  - **界面规则**：
    - T(t) 下面没有行和条带了（`sensors/sensorRows.tsx` 删除）。不是温度的读数，每一种是一张图（`utils/readingCharts.ts` 定有哪些图、每张画谁；`charts/readingPlot.tsx` 画），chip 排在 dT/dt 后面，和别的图一样占四格里的一格。同一种读数的所有仪器画在同一张图里、共用纵轴（§8"不让不同仪器共用一条带的轴"作废），图的 Show 菜单可以按仪器种类隐藏。是温度的读数仍画在 T(t) 的公共轴上。
    - 图表只在有东西可画时才有 chip、才画、才占格子；开着但没东西可画的图不显示，留在设置里，等下一个仪器来了再回来；四格满了要开新图时先让出这些闲置的（`gridChartCount`、`withRoomInGrid`）。
    - 温度计的 Reading 是 5 项：T、σ、Tmin–Tmax、dT/dt、Distribution（T₅₀ · ΔT₉₀）；点温度计只有 T 和 dT/dt。选 Distribution 会把 N(T) 切到这支温度计的测温区并打开 N(T)；选 dT/dt 不自动开图（用户："rate不需要自动打开右侧图表"）；dT/dt 的时间单位在菜单的 Time Unit。
    - 线类仪器的菜单多了 Reading（`profileLine/lineReadingMenu.tsx`、`utils/lineReadings.ts`）；热流箭头多了 Settings 填材料（`profileLine/flowSettings.tsx`），有材料并且画面有长度标定才有 q。
    - Type：带测温区的温度计 ↔ 热流箭头 ↔ 各种可选的面类传感器（三处存储之间互转，一步 Ctrl+Z；§9 第 4 条改了）。Front 的菜单多了 Locate By（A Set Temperature / The Steepest Change），后者就是把它原地变成 Edge。
    - 工具栏：Thermometer │ Thermoruler, Protractor │ Area │ More，去掉 Heat flow 键（用户："工具栏去掉 Heat flow"）。目录：Points 3 张、Lines 4 张、Areas 6 张（Area thermometer、Heat flow arrow、Isotherm area、Hot-spot tracker、Calorimeter、Heat loss）。
    - 播放器空白处右键：Clear all、Hide all 各一行，不再按种类分。界面上的 Annotation 一律叫 Note。
    - 仪器在界面上叫什么统一走 `instruments.ts` `instrumentName`：Edge sensor 在菜单、设置、Readings 表、CSV、提示里都叫 Front sensor。
  - **旧数据**：已经存着的五种不再可选的传感器照旧读、照旧画、照旧出现在图表和 CSV 里、照旧写回；它自己的 Type 菜单里多列一项它自己的种类。没有转换成基础仪器。
  - **读数**：基准（`instrumentBaseline.golden.json`）新增 19 项（9 条线各一份 `readings`、带测温区的温度计的 `median` / `spread`），已有的数字一个没动。
  - **AI**：显示了更多读数的温度计在 `virtualSensors` 里带上 T₅₀ / ΔT₉₀，标签显示的那个读数给曲线；`virtualSensorsNote` 的说明补了一句。**线类仪器的新读数（斜率、最热 / 最冷点、|∇T|、q）没有告诉 AI**；Lab Assistant 不知道读数图表。
  - **和条带时代相比少了的**：读数图表没有曲线拟合（原来条带上 Front 位置对 √t 的拟合没有了），不能叠到播放器上；传感器的温度读数画不画在 T(t) 上没有开关了（原来是行里的 chip），由放下 / 转换时给的 `log` 决定。
  - **可选的虚拟传感器现在是 9 种**（Charles 2026-12-15 说的是 10 种以上；被并掉的 5 种的读数都还在，只是算在基础仪器头上）。
  - 验收：`npm test` 1249 项全过（新增 `utils/lineReadings.test.ts`、`utils/readingCharts.test.ts`，改写 `thermometerReadings.test.ts`、`chartsBrought.test.ts` 等）；`tsc -b`、lint 仍是原有基线（lint 24 条都是旧文件的）；`vite build` 通过；app 侧 `tsc --noEmit`、`jest` 2349 项通过，两边核心文件逐字相同。无头 Chrome 在录像和照片集上实测（`instrument-shots.local/final.mjs`、`final2.mjs`、`final3.mjs`）：chip 的出现和消失、四格上限和闲置图让位、Show 菜单、各仪器的菜单和 Reading、Type 互转、目录、标签文字、华氏度、dT/dt 的时间单位、Readings 表。**没有实测的**：视频播放器、手机宽度、time-lapse 时钟下的读数图表、真实旧文档。

- **又一期：测温区多了圆环、画面上的标签互相避让（2026-12-23 定稿；草稿 12-22）**。
  - **圆环**（用户："温度计的读数区域应该再添加一个ring，可以测量圆环面积内的数据"、"差分温度计也补充环形测量区域"）：椭圆中间挖掉一个同形状的洞，只读环带里的像素；温度计的全部读数（T、σ、Tmin–Tmax 和两个点、分布、dT/dt）和差分温度计探头的温度都在环带上算。
    - 核心（app 仓库改、再同步）：`regionSample.ts` 的 `MeasureArea` 多一种 `kind: 'ring'` 和 `inner`（洞占外圈的比例，0.1–0.9，缺省 0.5，一律经 `ringInner` 读）；`virtualSensors.ts` 的 `ProbeArea.shape: 'ring'`、`holeSensorProbe`；`instruments.ts` 的 `ThermometerSpot.area: 'ring'`（没有 Type）。红蓝点永远落在环带上。
    - **存储**：温度计存成"椭圆 + 洞"——`measuringAreaType: 'ellipse'` 加一个只有圆环才写的 `measuringAreaInner`。这样已经发出去的 app 和旧网页读到的是外圈椭圆；如果另起一个 `'ring'` 类型，它们会把它当成洞中心的一个点。代码里一律问 `utils/thermometerSpot.ts` 的 `isRing` / `measuringAreaPick` / `measuringAreaFields`，不直接看这两个字段。差分温度计的探头存在 `sensors` 里，`area.shape: 'ring'`。firestore.rules 不用改。
    - 界面：温度计和探头的 Measuring Area 都是 Point / Rectangle / Ellipse / Ring；只有环带着色；洞的边上有一个自己的手柄；换成别的形状洞就没了，再选 Ring 是默认的一半。
    - app：能读、能画网站做的圆环，录像和照片的 Measuring Area 菜单里也能选 Ring（拍摄界面不能，原生读数不认洞；`sweepRegions` 对圆环走 JS）；**还没有调洞的手柄，也没上真机**。
    - AI：告诉 AI 的是外圈椭圆加 `hole` 和一句说明；overview 里的读数是环带的（和标签一致），`run_code` 里同名的 sensor 是整个椭圆。
    - 基准新增 3 项（两支圆环温度计、一个两个探头都是圆环的差分温度计），已有的数字一个没动。
  - **标签避让**（用户："两个sensor标签重叠了怎么解决？"、"温度计标签和传感器标签之间也要避让"、"线的标签也要参与避让"）：温度计的标签先定位，线的标签让开温度计（标签和图标），传感器的标签让开前两者；同一种之间也互相让。共同的规则：没人挡就不动；一步一步挪；先放下的仪器不动；找不到位置就留在原处；前一种标签不为后一种让。
    - `instruments/labelGeometry.ts`（分离轴判断，尺子的标签是斜的）、`thermometers/thermometerLabels.ts`（温度计上报自己的标签大小，`spreadPills` 往下挪、到底了就翻到图标上方）、`profileLine/lineLabels.ts` + `hungLabel.tsx`（线的标签画在 `HungLabel` 里，图层每次渲染后量一遍再挪：尺子的标签先沿尺子滑，再离开，再换边）、传感器的 `spreadLabels` 多一个 `inTheWay`。
    - 不避让的：温度计的标签和别的温度计的图标；任何标签和 Note。
  - 验收：`npm test` 全过（新增 `labelGeometry.test.ts`、`thermometerLabels.test.ts`、`lineLabels.test.ts`，`thermometerSpot.test.ts`、`virtualSensors.test.ts` 里圆环的几项）；`tsc -b`、lint 仍是原有基线；`vite build` 通过；app `tsc --noEmit`、`jest` 通过。无头 Chrome 实测：圆环温度计和圆环探头的菜单、拖洞、撤销、截图；四个朝向（0 / 90 / 180 / 270）下三种标签互不重叠。
  - Lab Assistant 的 `add_thermometer` 传来的测温区是一个词：认得的（rectangle / ellipse / ring）经 `utils/thermometerSpot.ts` 的 `areaPickNamed` 和 `measuringAreaFields` 落成温度计的字段，不认得的当成点——不会把一个温度计没有的类型写进文档。工具的 schema 没改（仍是 point / rectangle / ellipse），所以不用部署 functions。
- **同一批提交里另外两件小事（都只动网站显示层和那张表，没有走草稿）**。
  - **速度也按录像的时间单位写（2026-12-22；用户："把app的单位改成可以选择的"）**：原来只有温度计的 dT/dt 可以按秒 / 分 / 时写，现在前沿、边缘、热点追踪器的速度 v（`quantity === 'speed'`）也跟同一个选择（`chartSettings.ratePer`，一段录像一个）：传感器的标签、Reading 菜单、速度的读数图表。在哪里选：标签显示速度的传感器菜单里的 "Time Unit"（`instrumentMenu.tsx` `timeUnitItem`，和温度计那一行是同一个），或者 dT/dt 图和速度图的 ☰ 菜单（`ChartControls.timeUnit`）。算法没动：核心仍按秒读，写的时候乘（`instruments/rateUnit.ts` 的 `isPerTime`、`formatReading`、`shownPer`）；给 AI 的 overview 和 T(t) 的 CSV 仍按秒。长度单位没有做成可选。
  - **量角器多了最冷点的角度（2026-12-23；用户："温度尺是否也应该添加最冷点的角度？"、"画在同一张图里，符号用 θ(Tmax) 和 θ(Tmin)"）**：`INSTRUMENT_SPECS.protractor` 第六个读数 `cold`（核心，app 仓库改）；原来的 θ 改写成 θ(Tmax)，key 仍是 `hot`。两个角度是同一张读数图表（key 仍是 `θ|angle|hottest point`，开着的图照旧开着），最冷点画虚线，图的名字改成 "Hottest and coldest directions"。基准新增 27 个数（三个量角器 × 九帧的 `cold`），已有的数字一个没动。已经不能新建的环形传感器仍只有一个 θ。

部署：P1–P6、合并这一期和 2026-12-20 这一期都只动前端，只需 hosting（AI 读取那一项最后没有改提示词，也只需 hosting；P6 的核心文件网站的 functions 不用；温度计文档和 `profileLines`、`chartSettings` 的新字段现有的 firestore.rules 允许，不用部署 rules）。

## 7. 扩展预留（现在不做）

| 将来的功能 | 落在模型的哪里 | 现在要留什么 |
|---|---|---|
| 物体分割 | 新形态"掩膜"，点面类读法都能用 | 取样接口收"一组像素"，不收矩形 |
| 频率传感器 | 新时间算子；瓶颈是抽样帧数 | 无 |
| 时间差（time of flight） | 跨探针又跨时间的算子 | 时间算子的输入可以是多个读数 |
| 跟随移动物体的仪器 | 形状随时间变，或引用另一个仪器的输出 | `Instrument.shape` 将来可以是关键帧序列；读数可被别的仪器引用 |
| 颜色–温度 | 读可见光图，第二个数据源 | 取样接口带数据源参数 |

## 8. 不做的事

- 不合并三处存储，不迁移存量实验。
- 不把 T(r) 和 T(θ) 合成一张图：横轴不同。（T(t) 和 Sensor log 横轴相同，合并，见 §4.4。）
- ~~不让不同仪器共用一条带的轴。~~ 2026-12-20 作废：条带没有了，同一种读数的仪器画在同一张图里（§6 最后一条）。
- 不把面类 6 张卡片并成一张。（2026-12-20 起这 6 张是 Area thermometer、Heat flow arrow 和 4 种面类传感器；Distribution 的卡片没有了。）
- 不做自由公式或"任意两个仪器相减"。
- 不把形状 × 读法的组合矩阵直接给用户；用户看到的始终是有名字的仪器。
- 不动 app 的界面。app 这次只收核心文件的改动。

## 9. 待定

| # | 问题 | 默认 |
|---|---|---|
| 1 | 工具栏加 Area 后是 6 个按钮 | 加 |
| 2 | More 弹窗去掉物理主题分组 | 去掉，只按几何分 |
| 3 | 线类基础仪器的菜单加 "Add sensor on this line ▸"（原位再放一个 Gradient ruler / Front 等，原仪器保留） | 先不做 |
| 4 | Heat flux sensor 并入 region 这组的 Type | ~~不并（用户 2026-12-16 定过），旧 Heat flow 工具等 app 有传感器界面后再退~~ **2026-12-20 用户定：反过来并。Heat flux sensor 不再可选，它的读数归热流箭头；热流箭头成为面类这组的一个 Type（"Type 加热流"），见 §6 最后一条** |
| 5 | Rate 是否改成温度计上的一个读数 | ~~不改，Rate 仍是一张卡片；P5 提供互转~~ **2026-12-18 用户定：改。Rate 和 Area 都并进温度计，见 §6 末尾"计划外的一期"** |
| 6 | 核心改动在哪个仓库做 | app 仓库，再同步（CLAUDE.md 的规则） |

## 10. 验证

- 每期：`tsc -b`、`vite build`、`npm test`，以现有基线为准。
- P1：验收标准是看不到任何变化，和 P0 存的截图逐张对比。
- P2–P5：无头 Chrome 在 3010 上实测录像、视频、照片集三种播放器。
- P6：P0 的基准测试逐项不变。
