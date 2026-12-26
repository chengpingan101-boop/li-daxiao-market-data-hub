// 《李大霄投资战略（第三版）》每日大盘消息智能语义分析引擎
// 负责将任意财经快讯 / 大盘消息实时映射到：四大风向标维度、逆向情绪信号、黑五类/杠杆警报与李氏战略解读。

window.NEWS_ENGINE = (function () {
  // 规则词典：每条规则含维度、关键词、对大势底部的正向分(+表示利好价值/底部勇气，-表示泡沫/顶部淡泊/风险)、解读模板
  const RULES = [
    // 1. 汇金与政策风向标
    {
      dim: "huijin",
      dimName: "政策与国家队",
      keywords: ["汇金", "中央汇金", "国家队", "平准", "证金", "扩大ETF", "增持ETF", "护盘"],
      score: 36,
      signal: "bull_courage",
      tag: "国家队护盘",
      insight: "【风向标三·汇金动向】国家队大资金出手是“政策底”向“市场底”确认的定海神针，底部区域应保有逆向勇气。"
    },
    {
      dim: "huijin",
      dimName: "政策与国家队",
      keywords: ["国九条", "以投资者为本", "降准", "降息", "宽松", "稳增长", "市值考核", "央企市值", "高质量发展", "逆周期调节", "互换便利", "回购增持再贷款"],
      score: 28,
      signal: "bull_courage",
      tag: "重大政策利好",
      insight: "【政策与市场合一】顶层政策指向稳增长与保护投资者利益，书中强调“政策底领先市场底”，切忌在政策暖风频吹时盲目悲观。"
    },
    {
      dim: "huijin",
      dimName: "政策与国家队",
      keywords: ["退市", "严监管", "财务造假", "立案调查", "违规减持", "打击恶意做空", "从严监管"],
      score: 14,
      signal: "black5_warn",
      tag: "严监管排雷",
      insight: "【新国九条生态重塑】严监管与退市常态化利好核心好股票，同时加速“黑五类”垃圾股出清，远离绩差题材是唯一正道。"
    },

    // 2. 产业资本风向标
    {
      dim: "capital",
      dimName: "产业资本",
      keywords: ["回购", "注销式回购", "增持", "大股东增持", "产业资本增持", "高管增持", "承诺不减持"],
      score: 30,
      signal: "bull_courage",
      tag: "产业资本增持",
      insight: "【风向标一·产业资本】上市公司最了解自身内在价值，密集回购与增持往往说明股价已跌出极具吸引力的“黄金坑”。"
    },
    {
      dim: "capital",
      dimName: "产业资本",
      keywords: ["减持", "清仓式减持", "套现", "解禁", "抛压", "定增抽血", "高位套现", "质押爆仓"],
      score: -30,
      signal: "top_calm",
      tag: "产业资本减持",
      insight: "【风向标一·减持警报】大股东密集减持套现是典型的顶部或局部高估警示信号，切忌替产业资本“高位抬轿”。"
    },

    // 3. 市场估值与股债差风向标
    {
      dim: "valuation",
      dimName: "估值与红利",
      keywords: ["高股息", "红利", "分红", "股息率", "股债差", "股债收益差", "破净", "历史低位", "低估值", "蓝筹", "核心资产", "央国企", "银行", "水电"],
      score: 24,
      signal: "bull_courage",
      tag: "低估高息价值",
      insight: "【风向标二·估值锚】低市盈率、高股息蓝筹在无风险利率下行环境中极具性价比，契合“做好人、买好股、得好报”原则。"
    },
    {
      dim: "valuation",
      dimName: "估值与红利",
      keywords: ["泡沫", "百倍市盈率", "估值过高", "市盈率畸高", "透支", "高溢价", "次新暴炒", "ST", "退市风险"],
      score: -28,
      signal: "black5_warn",
      tag: "估值泡沫警示",
      insight: "【估值偏高摘熟苹果】极端高估值与绩差炒作属于典型“黑五类”风险区，应保持淡泊，严防本金永久性损失。"
    },

    // 4. 社保、养老金与长线资金风向标
    {
      dim: "social",
      dimName: "社保与长钱",
      keywords: ["社保", "社保基金", "养老金", "险资", "保险资金", "耐心资本", "长线资金", "中长期资金", "外资流入", "北向净买入", "MSCI", "宽基ETF净流入"],
      score: 26,
      signal: "bull_courage",
      tag: "长线聪明钱入市",
      insight: "【风向标四·社保长钱】社保、险资等耐心资本具备极强周期前瞻性，其持续入市为优质核心资产提供坚实支撑。"
    },
    {
      dim: "social",
      dimName: "社保与长钱",
      keywords: ["外资流出", "北向净卖出", "资金撤离", "基金赎回潮", "公募降仓"],
      score: -10,
      signal: "neutral_watch",
      tag: "短期资金流出",
      insight: "【资金面短期波动】短期资金流出易放大市场情绪震荡，应审视估值是否进入错杀区，坚持余钱投资避免盲目杀跌。"
    },

    // 5. 人性情绪与杠杆逆向风向标
    {
      dim: "emotion",
      dimName: "情绪与逆向",
      keywords: ["恐慌", "冰点", "地量", "绝望", "跌破3000", "3000点保卫战", "深蹲", "情绪低迷", "无人问津", "非理性下跌", "雪球敲入"],
      score: 22,
      signal: "bull_courage",
      tag: "逆向情绪冰点",
      insight: "【有时需勇气】市场极度悲观、舆论一边倒看空时，往往孕育着“买在无人问津时”的长期赔率，天很冷但不会永远冷。"
    },
    {
      dim: "emotion",
      dimName: "情绪与逆向",
      keywords: ["全民开户", "跑步进场", "沸腾", "狂热", "连板", "涨停潮", "爆炒", "概念炒作", "妖股", "逼空狂欢"],
      score: -24,
      signal: "top_calm",
      tag: "警惕舆论狂热",
      insight: "【有时需淡泊】人声鼎沸与题材爆炒时最需警惕“舆论一边倒”，切忌因恐惧踏空而追涨杀跌、替人抬轿。"
    },
    {
      dim: "emotion",
      dimName: "情绪与逆向",
      keywords: ["杠杆", "融资余额暴增", "配资", "借钱炒股", "股指期货", "两融飙升", "加杠杆"],
      score: -38,
      signal: "black5_warn",
      tag: "杠杆高危红线",
      insight: "【铁律警示】“杠杆是A股一切悲剧的根源！”两融激增或衍生品投机往往放大顶部脆弱性，务必严守余钱与零杠杆底线。"
    }
  ];

  function detectChannel(item) {
    if (item.channel === "people" || item.channel === "cctv" || item.channel === "custom") return item.channel;
    const text = `${item.source || ""} ${item.title || ""} ${item.summary || ""}`;
    if (text.includes("人民日报") || text.includes("人民网")) return "people";
    if (text.includes("央视新闻") || text.includes("央视财经") || text.includes("总台") || text.includes("新闻联播") || text.includes("央视网")) return "cctv";
    return "wire";
  }

  function analyzeNewsItem(item) {
    const channel = detectChannel(item);
    const isOfficial = channel === "people" || channel === "cctv";
    const authorityWeight = isOfficial ? 1.3 : 1.0;

    const text = `${item.title || ""} ${item.summary || ""}`;
    const matched = [];
    const dimScores = { huijin: 0, capital: 0, valuation: 0, social: 0, emotion: 0 };
    let totalScore = 0;
    let black5Alert = false;
    let leverageAlert = false;

    RULES.forEach((rule) => {
      const hits = rule.keywords.filter((kw) => text.includes(kw));
      if (hits.length > 0) {
        const boost = Math.min(1.4, 1 + (hits.length - 1) * 0.2) * authorityWeight;
        const s = Math.round(rule.score * boost);
        totalScore += s;
        dimScores[rule.dim] += s;
        matched.push({ ...rule, hits, appliedScore: s });
        if (rule.signal === "black5_warn") black5Alert = true;
        if (rule.tag === "杠杆高危红线") leverageAlert = true;
      }
    });

    // 确定主导分类与最终李氏战略信号
    matched.sort((a, b) => Math.abs(b.appliedScore) - Math.abs(a.appliedScore));
    const primary = matched[0] || null;
    const clampedScore = Math.max(-100, Math.min(100, totalScore));

    let signalType = "neutral_watch";
    let signalLabel = "中性观察 · 少交易持股";
    if (leverageAlert) {
      signalType = "black5_warn";
      signalLabel = "⛔ 杠杆红线警示";
    } else if (black5Alert && clampedScore <= 5) {
      signalType = "black5_warn";
      signalLabel = "⚠ 黑五类/泡沫警示";
    } else if (clampedScore >= 18) {
      signalType = "bull_courage";
      signalLabel = isOfficial ? "🔴 央媒定调 · 底部勇气信号" : "🔴 底部勇气 · 价值利好";
    } else if (clampedScore <= -18) {
      signalType = "top_calm";
      signalLabel = isOfficial ? "🟢 央媒提示 · 顶部淡泊防风险" : "🟢 顶部淡泊 · 谨防抬轿";
    }

    const baseInsight = primary
      ? primary.insight
      : isOfficial
      ? "【权威央媒定调】人民日报/央视财经代表顶层宏观经济与政策风向，建议重点关注其对实体经济、消费与高质量发展的长期定调。"
      : "【常规市场资讯】未触发极端估值、杠杆或四大风向标异动，遵循“交易的最高境界是少交易”，专注优质企业长期基本面。";

    const insight = isOfficial && primary
      ? `${baseInsight}（权威央媒信源已施加 1.3× 政策风向标权重）`
      : baseInsight;

    const tags = matched.slice(0, 3).map((m) => m.tag);
    if (!tags.length) tags.push(isOfficial ? "权威政策观察" : "常规财经");

    return {
      ...item,
      channel,
      isOfficial,
      score: clampedScore,
      dim: primary ? primary.dim : "general",
      dimName: primary ? primary.dimName : "综合宏观",
      signalType,
      signalLabel,
      tags,
      matchedKeywords: Array.from(new Set(matched.flatMap((m) => m.hits))).slice(0, 5),
      insight,
      dimScores,
      black5Alert,
      leverageAlert
    };
  }

  // 聚合今日全量快讯 + 实时大盘点位 -> 四大风向标综合研判与自动晨报/收评
  function aggregateDailyView(analyzedList, indices) {
    const sums = { capital: 0, valuation: 0, huijin: 0, social: 0, emotion: 0 };
    let bullCount = 0;
    let warnCount = 0;
    let neutralCount = 0;

    analyzedList.forEach((n) => {
      sums.capital += n.dimScores.capital;
      sums.valuation += n.dimScores.valuation;
      sums.huijin += n.dimScores.huijin;
      sums.social += n.dimScores.social;
      sums.emotion += n.dimScores.emotion;
      if (n.signalType === "bull_courage") bullCount++;
      else if (n.signalType === "top_calm" || n.signalType === "black5_warn") warnCount++;
      else neutralCount++;
    });

    // 结合实时上证指数位置做轻量估值中轴修正（3000点附近/以下强化底部安全边际，4500+强化淡泊提醒）
    const sh = indices.find((x) => x.key === "sh000001");
    let indexAdj = 0;
    if (sh && sh.price > 0) {
      if (sh.price <= 2850) indexAdj = 28;
      else if (sh.price <= 3150) indexAdj = 14;
      else if (sh.price >= 4500) indexAdj = -30;
      else if (sh.price >= 3800) indexAdj = -12;
    }

    const clamp = (v) => Math.max(-100, Math.min(100, Math.round(v)));
    const baro = {
      capital: clamp(sums.capital * 0.9),
      valuation: clamp(sums.valuation * 0.9 + indexAdj),
      huijin: clamp(sums.huijin * 0.85),
      social: clamp(sums.social * 0.95)
    };

    const composite = clamp(
      baro.valuation * 0.3 + baro.capital * 0.25 + baro.huijin * 0.25 + baro.social * 0.2 + clamp(sums.emotion * 0.35) * 0.15
    );

    let stance, stanceColor, actionPlan;
    if (composite >= 35) {
      stance = "底部勇气共振 · 坚定拥抱好股票";
      stanceColor = "red";
      actionPlan = [
        "今日消息面呈现政策/国家队/回购与低估红利多重正向共振，保持逆向投资定力。",
        "优先关注低PE、高股息率显著跑赢国债的央国企与核心蓝筹，坚持用长期余钱分批布局。",
        "严格遵循零杠杆铁律，不因盘中短期震荡而在底部区域盲目割肉。"
      ];
    } else if (composite >= 8) {
      stance = "温和偏多格局 · 少交易静享分红";
      stanceColor = "red";
      actionPlan = [
        "大势整体处于价值安全区间，政策面与长线资金环境友好。",
        "坚持“交易的最高境界是少交易”，守住现金流稳健的好公司，避免频繁换仓追热点。",
        "对涨幅过快、缺乏业绩支撑的小盘概念保持警惕，坚决远离“黑五类”。"
      ];
    } else if (composite > -22) {
      stance = "多空均衡震荡 · 理性观望重质地";
      stanceColor = "gold";
      actionPlan = [
        "今日多空资讯交织，市场未出现极端单边狂热或绝望信号。",
        "回归个股基本面与股债性价比，用五维选股模型逐一复核持仓质量。",
        "保留合理国债/存款安全垫，做到“不差钱”，从容应对结构性轮动。"
      ];
    } else {
      stance = "局部过热/风险抬头 · 保持淡泊防抬轿";
      stanceColor = "green";
      actionPlan = [
        "今日消息面触发较多减持、题材爆炒或高杠杆警示，需高度警惕“舆论一边倒”。",
        "对估值严重透支的高位“黑五类”与连板题材股果断远离，切忌恐惧踏空高位接盘。",
        "牢记“估值水平偏高预示摘熟苹果”，严禁融资加杠杆，守住长期本金安全。"
      ];
    }

    return {
      baro,
      composite,
      bullCount,
      warnCount,
      neutralCount,
      stance,
      stanceColor,
      actionPlan
    };
  }

  // 离线/示范兜底大盘实时行情（仅在浏览器无法访问第三方行情接口时自动启用）
  const FALLBACK_INDICES = [
    { key: "sh000001", name: "上证指数", code: "000001.SH", price: 3342.18, change: 18.42, pct: 0.55 },
    { key: "sz399001", name: "深证成指", code: "399001.SZ", price: 10586.4, change: 42.15, pct: 0.4 },
    { key: "sh000300", name: "沪深300", code: "000300.SH", price: 3928.65, change: 26.8, pct: 0.69 },
    { key: "sh000016", name: "上证50", code: "000016.SH", price: 2668.9, change: 21.3, pct: 0.8 },
    { key: "sz399006", name: "创业板指", code: "399006.SZ", price: 2195.22, change: -6.45, pct: -0.29 },
    { key: "r_hkHSI", name: "恒生指数", code: "HSI.HK", price: 20145.6, change: 188.4, pct: 0.94 }
  ];

  // 离线/示范兜底 人民日报 & 央视新闻 & 市场快讯（用于未开桥接或离线时展示完整结构）
  const FALLBACK_PEOPLE = [
    {
      id: "fb_people_1",
      channel: "people",
      time: "今日",
      source: "人民日报 · 人民网财经（示范）",
      title: "人民日报财经观察：壮大“耐心资本”，推动社保基金、险资与中长期资金加速入市",
      summary: "文章指出，落实新“国九条”与高质量发展要求，引导中长期资金重点布局高股息、低估值与治理规范的核心蓝筹企业，夯实资本市场长期健康运行根基。",
      url: "http://finance.people.com.cn/"
    },
    {
      id: "fb_people_2",
      channel: "people",
      time: "今日",
      source: "人民日报 · 人民网财经（示范）",
      title: "人民网财经：央国企市值考核与分红回购机制持续发力，以投资者为本生态加速成型",
      summary: "多家国有大行、能源与公用事业龙头加大现金分红与注销式回购力度，提升长期回报稳定性，同时严监管加速绩差股出清。",
      url: "http://finance.people.com.cn/GB/70846/index.html"
    }
  ];

  const FALLBACK_CCTV = [
    {
      id: "fb_cctv_1",
      channel: "cctv",
      time: "14:30",
      source: "央视新闻 · 央视财经（示范）",
      title: "央视财经：稳增长宏观政策持续加力，货币流动性保持合理充裕支撑实体经济回升向好",
      summary: "央行综合运用降准降息与结构性工具支持实体与资本市场稳定，宽基ETF与核心资产获长线机构持续增配。",
      url: "https://jingji.cctv.com/"
    },
    {
      id: "fb_cctv_2",
      channel: "cctv",
      time: "11:45",
      source: "央视新闻 · 央视财经（示范）",
      title: "央视财经提醒：警惕部分微盘概念炒作与大股东违规减持风险，严把上市与退市监管关",
      summary: "专家指出，在退市常态化与严格减持新规下，投资者应远离缺乏业绩支撑的高估值题材股，避免盲目加杠杆追高。",
      url: "https://jingji.cctv.com/"
    }
  ];

  const FALLBACK_NEWS = [
    {
      id: "fb3",
      channel: "wire",
      time: "13:32",
      source: "示范快讯 · 估值面",
      title: "十年期国债收益率维持低位运行，上证50与中证红利股债收益差继续处于历史高位区间",
      summary: "统计显示核心银行及公用事业蓝筹股息率普遍超过4.5%，相对无风险利率具备显著长期配置吸引力。"
    },
    {
      id: "fb6",
      channel: "wire",
      time: "09:36",
      source: "示范快讯 · 国家队",
      title: "宽基ETF盘中持续放量净流入，中央汇金及大型机构稳定器作用再度显现",
      summary: "沪深300与上证50核心ETF申购活跃，市场底部承接力量稳固，红利低波板块表现抗跌。"
    }
  ];

  return {
    analyzeNewsItem,
    aggregateDailyView,
    FALLBACK_INDICES,
    FALLBACK_PEOPLE,
    FALLBACK_CCTV,
    FALLBACK_NEWS
  };
})();
