// 她写的字 → 送去念的字。规矩是只写要说出口的，可模型有时还是会写动作、表情符号、网址、列表，照着念就很怪。
//
// 一条原则：漏掉一个真要说的字，比多念一个怪符号糟得多。所以括号里的东西只有从头到尾都认得出是动作、神态，才不念；
// 有一个字不认得就照念。算式、比分、时间、C# 这类名字里的符号，原样留着，怎么读归语音服务管。
// 字幕、场记和念出来的是同一份：主人插嘴时她说到哪儿、下播后核对她答应过什么，都拿念过的字去比，两份对不上就全乱了。
// 她原本写了什么，场记的后台那几行里有。

const FAR = 40 // 括号开了，过这么多个字还没关，就当它不成对
const GAP = '\u0001' // 拿掉了东西的地方，最后变成一个空格，或者什么都没有

// ———— 动作和神态 ————

const only = parts => new RegExp(`^(?:${parts})+$`, 'u')
// 动身上的哪儿：「抖了抖耳朵」「尾巴摇来摇去」。大肥鱼还有鳍和泡泡
const BODY = '(?:后脑勺|脑袋|脑门|额头|头发|刘海|头|眉毛|眉头|眉|睫毛|眼睛|眼角|眼|鼻子|嘴角|嘴唇|嘴巴|嘴|舌头|牙|脸颊|脸蛋|腮帮子?|脸|下巴|耳朵|脖子|肩膀|肩|胳膊|手臂|手指|手心|拳头|手|胸膛|胸口|胸|肚子|肚皮|腰|背|二郎腿|腿|膝盖|脚尖|脚丫子?|脚|衣角|袖子|裙摆|尾巴|鱼?鳍|泡泡)'
const MOVE = '[揪抖甩摇摆晃挺竖翘揉捏掐戳拽扯摸抚挠抓拍捶踢踩跺抬举伸缩蜷托捧咬舔抿嘟鼓撅皱挑眨眯瞪闭睁捂遮擦抹吐吹摊耸叉绞搓攥握撩拨捋整埋贴蹭顶扶垂仰转扭扬勾歪低张]'
/** 说话的时候顺带做的，写在哪儿都是动作 */
const TELL = [
  // 动一动哪儿。光写「抬腿」的不在这里：那可能是在教大家做操
  `(?:${MOVE}(?:(?:了|一)?${MOVE}|了(?:一?下)?|着|起|住|紧|开|出)(?:自己的?|小)?${BODY}|(?:小)?${BODY}(?:一?${MOVE}了?(?:来${MOVE}去|${MOVE}(?:的)?)|一亮|亮晶晶|微红|泛红|通红|发红|发烫|放光|耷拉(?:着|下来)?))`,
  // 笑和哭
  '[大偷苦傻坏微轻憋窃冷干狂憨假嗤嬉]笑|笑(?:出声|嘻嘻|眯眯|了笑|一笑)?|[大痛假爆]哭|哭(?:哭|唧唧|出声)?|抽泣|哽咽|啜泣|流泪|落泪|泪目|泪奔|[抹擦]眼泪',
  // 叹气、喘气、清嗓子
  '长?叹(?:了?一?口)?气|长叹(?:一声)?|深?吸(?:了?一?口)?气|深呼吸|呼气|[松喘](?:了?一?口)?气|倒吸(?:了?一口)?[凉冷]气|清(?:了?清)?嗓子?|咳(?:咳|嗽|了?[两几一]?声)?|打(?:了?一?个)?(?:哈欠|寒[战颤]|冷[战颤]|喷嚏|嗝)|吸(?:了?吸)?鼻子',
  // 头、脸、眼睛、嘴
  '[挠抓](?:了?挠|着)?(?:后脑勺|脑袋|头|脸|下巴)|歪(?:了?歪|着)?(?:脑袋|头)|摇(?:了?摇|着)?头(?:晃脑)?|点(?:了?点|着)?头|[低抬扭转回探扶甩](?:了?[低抬扭转回探扶甩]|下|起|过|着)?(?:脑袋|头|脸)|扶额|别过[头脸]去?',
  '捂(?:住|着|起)?(?:脸|嘴|眼睛?|耳朵|胸口|肚子|心口)|遮(?:住|着)?脸|脸(?:一下子)?(?:都|就)?红(?:了|透了)?|红着?脸|眨(?:了?眨|巴|着)?眼睛?|翻(?:了?一?个)?白眼|瞪(?:大|圆|着)?眼睛?|眯(?:起|着)?眼睛?|闭(?:上|着)?眼睛?|吐(?:了?吐)?舌头?|[嘟撇噘撅抿咧鼓](?:了?[嘟撇噘撅抿咧鼓]|起|着)?(?:嘴巴?|腮帮子?|脸)|咬(?:着|住|了?咬)?(?:嘴唇|手指|牙|手帕)|托(?:着)?腮|揉(?:了?揉|着)?(?:眼睛?|脸|头|鼻子|太阳穴|肚子)|擦(?:了?擦)?(?:汗|嘴)|冷汗|冒汗|黑线|流口水|咽(?:了?一?下)?口水',
  '[移转]开(?:视线|目光)|目光(?:游移|闪躲)|眼神(?:飘忽|躲闪|闪躲)|两眼(?:放光|发光)|看(?:了?看|着|向)?(?:镜头|别处|一边|天花板)|望(?:着|向)?(?:天|远方|天花板)|盯着(?:屏幕|镜头|弹幕)?',
  // 手和身子
  '叉(?:着)?腰|摊(?:了?摊|开)?手|耸(?:了?耸)?肩膀?|[挥招摆](?:了?[挥招摆]|着)?手|拍(?:了?拍)?(?:手|胸[口脯]?|桌子?|大腿|脑[门袋]|头|脸|肚子)|鼓(?:起)?掌|拍手|比(?:了?一?个)?(?:大)?(?:心|耶|剪刀手|大拇指)|竖(?:起)?大拇指|[鞠](?:了?一?个?)躬|敬(?:了?一?个)?礼|行礼|抱拳|合十|握(?:紧)?拳头?|挥(?:舞)?拳头?|跺(?:了?跺)?脚|搓(?:了?搓)?手|发抖|颤抖|哆嗦|瑟瑟发抖|缩(?:了?缩|成一团|(?:着|了|起)?(?:脖子|脑袋|头|身子))|扭(?:来扭去|捏)|打滚|转圈圈?|转(?:了?一?个)?圈圈?|蹦(?:蹦跳跳|跶|起来)|跳(?:起来|来跳去|脚)|倒地(?:不起)?|晕倒|昏倒|瘫(?:倒|坐|软)|趴(?:下|倒|在桌上)|跪(?:下|了)?|戳戳|盯(?:着)?看|盯|假装没(?:听见|听到|看见|看到)|冒(?:了?一?个)?泡泡|摸(?:了?摸)(?:头|脑袋|下巴|鼻子|肚子)|戳(?:了?戳)?手指|对手指|绞手指|撒花|撒娇|卖萌|蹭(?:了?蹭)|贴贴|抱抱|吐血|喷水|流汗|傻眼|星星眼|做?(?:了?一?个)?鬼脸|抛(?:了?一?个)?媚眼|飞吻|吃瓜|石化|凌乱|裂开|手动狗头|狗头(?:保命)?|凑近(?:镜头|屏幕|话筒|麦克风)?|伸懒腰|探(?:出)?(?:脑袋|头)',
  // 声音大小、停一停
  '[小低轻悄大]声|小小声|压低(?:了)?(?:声音|嗓门|嗓子)|提高音量|嘀咕|嘟囔|自言自语|碎碎念|哼(?:着|起)?(?:歌|小曲)|沉默|停顿|顿了?顿|思考(?:中)?|沉思|思索|发呆|愣(?:住|了?愣|了?一下)?|呆住|陷入(?:沉思|沉默|回忆)|想了想|棒读|拖长(?:了)?声?音|学[猫狗]叫|吹(?:了?一?声?)口哨|打(?:了?一?个)?响指|小声哔哔|嘟嘟囔囔|絮絮叨叨|(?:声音|语气)(?:(?:突然|忽然|瞬间|越来越|渐渐|逐渐)(?:变得|变)?|变得|变)(?:小|大|低|轻|高|弱|严肃|认真|低沉|温柔|沉重)|憋(?:着|住)(?:不笑|笑)|笑得(?:直不起腰|喘不过气|前仰后合|东倒西歪|停不下来)|笑出(?:了)?(?:声|眼泪)',
].join('|')
/** 光写一个心情的 */
const MOOD = '开心|高兴|兴奋|激动|感动|欣慰|害羞|娇羞|羞涩|无奈|无语|无辜|尴尬|得意|骄傲|自豪|委屈(?:巴巴)?|可怜(?:巴巴|兮兮)?|生气|气鼓鼓|愤怒|恼火|心虚|心疼|心痛|难过|伤心|悲伤|失落|沮丧|惊讶|惊喜|吃惊|震惊|惊恐|惊呆|疑惑|困惑|迷茫|迷惑|茫然|好奇|嫌弃|鄙视|傲娇|调皮|俏皮|狡黠|温柔|宠溺|紧张|慌张|慌乱|害怕|懵|懵逼|呆|困|疲惫|疲倦|崩溃|绝望|陶醉|满足|期待|严肃|一本正经|若有所思|不好意思|不服气|不屑|哀怨|幽怨|气呼呼|气冲冲|泪?眼泪?汪汪|泪汪汪|一脸认真|理直气壮|手忙脚乱|手足无措|灵机一动|恍然大悟|目瞪口呆|面无表情|心满意足|兴致勃勃|兴高采烈|垂头丧气|咬牙切齿|义正[言词辞][辞严]|语重心长|阴阳怪气|嘴硬|欲言又止|哭笑不得|如释重负|心有余悸|大惊失色|不怀好意|意味深长|神秘兮兮|神神秘秘|贱兮兮|乐呵呵|美滋滋|眼巴巴|慢悠悠|心里一[紧惊沉暖]'
const FOOD = '(?:水|奶?茶|咖啡|可乐|果汁|零食|薯片|饼干|蛋糕|小?鱼干|苹果|面包|雪糕|糖|饭)'
/** 要起身去做的。也可能是在劝观众做，所以只有单独成一句的时候才当动作 */
const DEED = `${MOVE}${BODY}|[端拿捧](?:起|着)${FOOD}|[抿嘬吸喝咬啃吃嚼舔](?:了?一?[大小]?口|着)${FOOD}?|[喝吃啃嚼]${FOOD}|坐(?:下|直|好|正)|站(?:起来|起身|好|直)|起身|躺(?:下|平|倒)|伸(?:了?一?个)?懒腰|扭(?:了?扭)?腰|打字|走(?:过来|过去|开|来走去)|跑(?:开|过来|过去|来跑去)|关灯|开灯|关(?:上)?门|开门|唱(?:歌|着)|跳舞|音乐(?:响起|停)|停下来`
/** 也是，不过得写明对着什么，才算动作：「（拿起杯子）」 */
const REACH = '看(?:了?看|了?一眼|着|向)|偷[看瞄听]|凑(?:到|近|过来|过去)|瞄了?一?眼|瞥了?一眼|翻(?:了?翻)|敲(?:了?敲)|挪(?:了?挪)|整理|调整|拿(?:起|出|来|过)|放下|抱(?:起|住|着|紧)|裹(?:紧|着)|钻(?:进|到)|躲(?:进|到|在)?|靠(?:着|在|过来)|走(?:到|向)|播放|放起?'
const THING = '大家|观众|你们?|屏幕|镜头|话筒|麦克风?|耳机|弹幕|键盘|鼠标|手机|杯子|水杯|抱枕|玩偶|书|笔记|本子|桌子|门|窗外|窗边|外面|里面|旁边|后面|前面|身后|角落里?|地上|地板上?|桌[上下]|椅子上?|床[上底边]?|小?被[子窝]里?|水面|枕头|沙发上?|小?手|头|脑袋|脸颊?|眼睛?|眼神|嘴角?|耳朵|尾巴|肩膀?|身子|身体|视线|目光|声音|眼泪|泪水|汗|气|音乐|歌'
/** 跟着动作一起出现的零碎，光有它们不算动作 */
const LINK = '轻轻|悄悄|偷偷|默默|慢慢|缓缓|静静|突然|忽然|忍不住|不由得|不自觉|情不自禁|下意识|小心翼翼|有[点些]|一脸|满脸|满眼|用力|使劲|疯狂|拼命|认真|假装|继续|然后|接着|一边|边|又|再|先|正|在|微微|稍微|稍稍|狠狠|猛|连连|不停|反复|来回|左右|四处|到处|原地|当场|瞬间|立刻|懒洋洋|傻乎乎|[了着过地得一上下来去到向往朝对把被给和跟与并]|前|后|深深|起来|下来|下去|过去|过来|出来|出去|回来|进去|进|出|外|里|一会儿?|半天|自己|的|[一二两三四五六七八九十几半\\d]+(?:秒钟?|分钟|下|声|圈|遍|次|口|步)|好几[秒下声圈遍次步]|说(?:道|着)?|问|回答|开口'
const ACT = only(`${TELL}|${MOOD}|${DEED}|${REACH}|${THING}|${LINK}`)
const HAS_TELL = new RegExp(TELL, 'u')
const HAS_MOOD = new RegExp(MOOD, 'u')
const HAS_DEED = new RegExp(DEED, 'u')
const HAS_REACH = new RegExp(REACH, 'u')
const HAS_THING = new RegExp(THING, 'u')

const HOW = 'softly|quietly|nervously|loudly|awkwardly|happily|sadly|gently|slowly|shyly|excitedly|dramatically|deeply|slightly|heavily|sheepishly|a (?:little|bit|lot)|again|out loud|to (?:my|her|him)self|(?:at|to|toward|towards) (?:the )?(?:camera|screen|chat|you|everyone|audience|side)|under (?:my|her|his) breath|in (?:relief|surprise|confusion|embarrassment|disbelief)|away|around|up|down|back|closer|in|up and down|while|and|then'
const DOES = '(?:laugh|giggl|chuckl|sigh|smil|grin|smirk|wink|blink|nod|wav|bow|shrug|gasp|cough|sniff|sniffl|sob|pout|blush|yawn|stretch|whisper|mumbl|mutter|humm?|gulp|clapp?|facepalm|shudder|trembl|paus|think|danc|spinn?|jump|bounc|star|gaz|peek)(?:e?s|ing|ed)|cr(?:y|ies|ying)|laughter|laugh|giggle|sigh|gasp|yawn|whisper|facepalm|pause|(?:tilt|shake|nod|scratch|cock|lower)(?:s|es|ing)? (?:(?:my|her|his|the) )?head|clear(?:s|ing)? (?:(?:my|her|his) )?throat|roll(?:s|ing)? (?:(?:my|her|his) )?eyes|rub(?:s|bing)? (?:(?:my|her|his) )?eyes|tak(?:es?|ing) a (?:deep )?breath|look(?:s|ing)? (?:away|around|up|down)|lean(?:s|ing)? (?:in|closer|back|forward)'
const ACT_EN = new RegExp(`^(?:(?:${HOW}) )*(?:${DOES})(?:,? (?:${HOW}|${DOES}))*$`, 'i')
/** 也可能是在说一件事：「my hobby (dancing)」 */
const MOVES_EN = /danc|spin|jump|bounc|stretch|think|look|lean|star/i
/** 星号里写的常常是原形：*wave* */
const ACT_STAR = /^(?:laugh|giggle|chuckle|sigh|smile|grin|smirk|wink|blink|nod|wave|bow|shrug|gasp|cough|sniff|sob|pout|blush|yawn|stretch|whisper|mumble|hum|gulp|clap|dance|spin|jump|bounce|hug|poke)$/i
const ACT_JA = only('[大爆苦微失]?笑い?|にこにこ|にこっ|にっこり|ニヤニヤ|ニヤリ|[号]?泣き?|涙目?|汗|冷や汗|照れ(?:る|笑い|ながら)?|ため息(?:をつく)?|小声で?|ひそひそ|手を(?:振る|振って|叩く|合わせる|挙げる)|首を(?:かしげる|傾げる|かしげて|横に振る|縦に振る)|頷く|うなずく|頷いて|お辞儀(?:する|をする)?|拍手|ぺこり|ペコリ|ドヤ顔?|きょとん|しょんぼり|もじもじ|そわそわ|じーっ|ぎゅっ|目を(?:そらす|逸らす|こする|閉じる|丸くする)|頬を(?:膨らませる|赤らめる)|あくび(?:をする)?|伸び(?:をする)?|深呼吸|咳払い|沈黙')

// ———— 拿掉以后句子缺一块的 ————

/** 说的就是这个动作、这个表情、这几个字，不是在做 */
const NAMED = '第.{1,3}[步招式个幕关章集]|(?:表情|动作|手势|姿势|舞步|动画|表情包|贴纸|头像|动图|符号)|[招绝大]招|必杀技|技能|特技|才艺|习惯|毛病|口头禅|爱好|症状|反应|惩罚|任务|挑战|要求|规则|步骤|暗号|信号|提示|答案|谜底|选项|题目|关键|关键词|标[签记题]|成语|台词|歌名|单词|汉字|漢字|文字|[个的]词|[个的]字|命令|指令|角色|人设|性格|属性|主题|状态|心情|情绪|语气|言葉'
const NAMING = new RegExp(`(?:(?:${NAMED})(?:就|都|只)?(?:是|为|叫做?|[:：])?|写着?|[打发刷]了?[一]?个|(?<![不别乱大尖惨吼])叫[做作]?|(?<!说)的(?:就|都|只)?是|只会|学会?|练习?|[多少]做|来个|来一[个段次]|包括|比如|例如|表示|代表|意思是|变成|等于|而不是|和|或者?|与|以及|跟着?我(?:一起)?(?:做|学|念|练)[:：]?|一起(?:来|做|学|念|练)[:：]?|[“「『《])\\s*$`, 'u')
const NAMING_EN = /\b(?:button|key|emote|emoji|move|pose|gesture|word|sign|command|skill|answer|sticker|called|named|means?)s?\s*$/i
/** 一样一样数出来的：「（点头）和（摇头）」「A（笑）还是 B（哭）」 */
const LISTED = /[）)】\]]\s*(?:、|和|或者?|与|及|以及|还是|跟)\s*$/u
const LISTING = /^\s*(?:、|和|或者?|与|及|以及|还是|跟)[^，。！？,.!?\n]{0,4}[（(【[]/u
/** 标记之间隔着别的字的不算：「[开心]和你说[害羞]」 */
const PAIRED = /^\s*(?:、|和|或者?|与|还是)\s*[（(【[]/u
/** 后面接着的字离了它不成话：「（笑）了」「（紧张）的时候」「（拍手）をお願いします」 */
const LEANING = /^(?:了(?![解然不])|着(?![急火凉重迷])|过(?![来去分会年一])|的(?!确)|是(?![啊的呀哦吧吗嘛呢不这那我你他她因谁])|用来|表示|代表|[”」』》])|^\s*(?:を|って|という|が(?![んっ])|の(?![んどぞ])|です|は(?![いやっぁじぁー]))|^\s*(?:的|这个|那个|这种|这样的)?(?:表情|动作|手势|姿势|符号)/u
/** 「这个动画（挥手）我做了三天」：前面是说哪一个、哪一招。「这个嘛（挠头）我也不知道」不是 */
const WHICH = /(?:[这那哪每某一两几三]|\d)(?:个|种|招|款|张|首|套|组|段|节|条|只|位|道|类)[^，。！？!?,.、…\s\u0001]{0,8}(?<![嘛呢吧啊呀哦啦了诶哎噢喔咯哟吗个])$/u
/** 直着的引号分不出前后，数一数前面有几个：「（笑）"你说什么"」的引号是后一句的 */
const quoted = (before, after) => (before.split('"').length - 1) % 2 === 1 && (/"\s*$/.test(before) || after.startsWith('"'))
/** 拿掉括号，这句话就缺一块：里面写得再像动作，也是要说的 */
const needed = (before, after) => quoted(before, after) || LISTED.test(before) || LISTING.test(after) || NAMING.test(before) || NAMING_EN.test(before) || /(?:^|[^A-Za-z])[A-HJ-Z]\s*$/.test(before) || LEANING.test(after)

/**
 * 括号里从头到尾是不是动作、神态。before、after：括号前后的字。
 * 不是单独成一句的（跟在一个字后面），只认说话时顺带做的：「起来活动活动（扭扭腰、喝口水）」是正经话
 */
function acting(inside, before, after, star) {
  const text = inside.replace(EMOJI, '').normalize('NFKC').replace(/[\s!~。.…—-]+$/u, '').trim()
  if (!text || [...text].length > 24 || /\d$/.test(before) || /[?!"“”「」『』《》:]/u.test(text)) return false
  if (needed(before, after)) return false
  // 「左键是攻击（挥手）」是在教按键，「念 xiao（笑）」是在教字
  if (!star && (/(?:按|键|技能|指令)[^，。！？,.!?、…\n]{0,8}$/u.test(before) || /[念读拼]\s*[a-z]+\s*$/iu.test(before))) return false
  // *动作* 前面隔着空格就算单独的；两边都紧挨着字的多半是加重：「先*深呼吸*再按」
  const alone = !/[\p{L}\p{N}]\s*$/u.test(before) || Boolean(star) && /\s$/.test(before)
  // 夹在一句话中间，前后都没有停顿。「哼（扭头）才不告诉你」「我赢了（得意）你服不服」前面那半句已经完了，不算
  const mid = /[\p{L}\p{N}]\s*(?<![嘛呢吧啊呀哦啦了诶哎唉哼嘿哈噢喔咯哟吗])$/u.test(before) && /^\s*[\p{L}\p{N}]/u.test(after)
  if (mid && (star || WHICH.test(before))) return false
  const latin = /^[a-z ,']+$/i.test(text)
  // 夹在中间的，只认「(laughs)」这样写的：「my friend (crying) called me」是在说一件事
  if (mid && latin && !/^(?:[a-z]+ly )?[a-z]+s\b/i.test(text)) return false
  // 「先停（pause）」是在说这个词的英文
  if (latin) return (star || !/\p{sc=Han}$/u.test(before)) && ACT_EN.test(text) && (alone || !MOVES_EN.test(text)) || star === true && ACT_STAR.test(text)
  if (ACT_JA.test(text.replace(/[\s、。…~]/gu, ''))) return true
  // 叠着写的先并成两遍：「哭哭哭哭」太长了，正则会算很久
  const words = text.replace(/[\s,，。.;;…~～]/gu, '').replace(/(.{1,4}?)\1{2,}/gu, '$1$1')
  const parts = words.split('、')
  if (!parts.every(p => ACT.test(p))) return false
  if (parts.length > 1 && !alone) return false // 一样一样数出来的，多半是在说有哪些
  if (HAS_TELL.test(words)) return alone || !/的$/.test(words) // 「他说（笑着说的）」是在讲别人
  // 「（开心的）」「（有点困）」「（又困了）」是在说话，「心情（开心）」也是
  if (HAS_MOOD.test(words)) return !mid && !/[的了]$|^(?:有[点些]|又|再)/u.test(words) && !/(?:心情|状态|情绪|感觉|是|很|太|特别|非常|比较)\s*$/u.test(before)
  return alone && (HAS_DEED.test(words) || HAS_REACH.test(words) && HAS_THING.test(words))
}

// ———— 颜文字 ————

const EYES = 'ωڡДдз▽△∀□◡‿﹏ᴥᴗㅂㅅㅁ◕●◉⊙≧≦╯╰╥╬﹃﹄︶︿‸˘˙‵′´｀ﾟ゜°•\u0300\u0301\u0302\u309A\u309Bಠಥಡლ๑❛❜◠◔☉✧✿｡･・￣ˊˋ⌒ᗜ＾＞＜ʘ◍⁄∠ʖ\u0361\u035c'
/** 只由画脸的那些笔画凑成 */
const FACE = new RegExp(`^[${EYES}\\s;:；*'"~\`^<>_＿=/\\\\|.,\\-－−#+oOTtuUvVwWxXqQnÒÓòóｏっつづノﾉシツヘヮー〃口人益皿艹一へεο⊂⊃」「。ง✪★☆♡♥／＼눈]+$`, 'u')
const strokes = text => [...text].filter(c => EYES.includes(c)).length
const MOUTH = '[ω﹏▽∀дДㅂㅅㅁᴗ︿‿◡□△ε皿益口ー︶]'
/** 两只一样的眼睛夹着一张嘴：>ω<、T▽T。平常写字不会这样，有一处就算 */
const PAIR = new RegExp(`>\\s?${MOUTH}\\s?<|[/／]${MOUTH}[＼\\\\]|([\\^=TQOoXxUuVv;*'"~☆★艹－−-])\\s?${MOUTH}\\s?\\1`, 'u')
const EYED = String.raw`\^[\s_.\-owvWO・･]?\^|\^_[−~-]|[−~-]_\^|>[\s_.\-owO]?<|-[_.]-|=[_.w]=|@[_.]@|;[_.]?;|\*_\*|\+_\+|→_→|←_←|눈_눈|[TQ][_.^-][TQ]|[oO0]_[oO0]|[oO]\.[oO]|[xX]_[xX]|[uU]_[uU]`
const FACE_PLAIN = new RegExp(`^[\\s*;'"~=]*(?:${EYED})[\\s*;'"~=]*$`)
/** 手柄上的键「（□ > □ > △）」、教人认的字母「（Дд）」：光有这些，没有眼睛，不是脸。从头到尾就是一样的两只眼睛夹着一张嘴的才是，「（X□X）」是三个键 */
const KEYS = /^(?:[□△▽oOxX+/\-\s]+|(?=.*[□△▽])[□△▽oOxX+/\-\s>→＞|｜,，、]+|[ωдДзㅂㅅㅁ\s]+)$/u
function isFace(inside) {
  if (KEYS.test(inside)) return !/x/i.test(inside) && PAIR.exec(inside)?.[0] === inside.trim()
  if (FACE_PLAIN.test(inside)) return true
  inside = inside.replace(/(?<=[╯￣>＞]\s?)3(?=\s?[╰￣<＜])/u, 'ε') // 撅着的嘴有时写成 3
  return FACE.test(inside) && (strokes(inside) > 1 || PAIR.test(inside))
}
/** 脸旁边的手，和掀掉的桌子 */
const ARM_LEFT = /(?:┬─+┬\s*ノ?\s*|[Ｏｏヽヾ＼\\¯_٩乁ლ凸╮└┌┐╰Σε=]+)$/u
const ARM_RIGHT = /^(?:[ﾉ/\\／＼_¯٩۶و╯╭┘┐┌┛︵︴彡✧ง凸Ｏ]|[ノっつづツヅシゞ](?![\p{sc=Hiragana}\p{sc=Katakana}])|\s*[┻┳][━─]+[┻┳])+/u
/** 用字母当手的，两只都在才算：o(╥﹏╥)o、d(^_^o)。「答案是D(≧▽≦)」的 D、「(^_^)O型血」的 O 是要说的 */
const HANDS = /(?<![A-Za-z])(?:[oO]|m|d)$/
/** 不带括号的。两边不能挨着字母和数，免得拆了别的词 */
const BARE = new RegExp(String.raw`(?<![\w)\]^=<>*+-])(?:\^[_.\-ow]?\^;*|>[_.ow]<|-_-[zZ]*|→_→|←_←|ʕ[^ʔ\n]{1,8}ʔ|=[_w]=|@_@|;_;|T[_^]T|Q_Q|[oO]_[oO]|TvT|TwT)(?![\w([^=<>*+-])`, 'g')
const SMILE = /(?<![\w:;=(（])[:;=]['-]?(?:\)+|\(+|(?<=(?:^|[\s。，！？!?,.~～…\u0001])[:;=]['-]?)[DP])(?=$|[\s。，！？!?,.])/g // 「第一题:D」「答案=D」是选项
/** 用字母拼的。「有人打了个 QAQ」是在说这几个字，不能去 */
const SPELLED = /(?<![\w\-「“"『])(?:QAQ|QwQ|QWQ|QVQ|TAT|OvO|OwO|UwU|orz|Orz|OTZ)(?=$|[^\w\-」”"』])/g
const TOLD = /(?:[个打发刷写叫说念读是]|\b(?:a|an|the|typed?|says?|said|wrote|write))\s*$/i
const OTHER = /[。！？!?，,、；;：:…～~.\n\u0001]/
const GREET = /(?:谢谢|感谢|多谢|欢迎|恭喜|[@＠])\s*$/u
/** 名字里紧挨着的字和她写的对得上几个。只对上一个的不算，除非名字那边就一个字：有人叫「睡着了QAQ」，「我又输了QAQ」不是在叫 */
const alike = (name, text) => {
  let n = 0
  while (n < name.length && name[n] === text[n]) n++
  return n > 0 && n >= Math.min(2, name.length)
}
/**
 * at 起的 size 个字是不是谁名字里的。整个名字就是它，或者紧挨着的前面、后面的字也和名字里的一样，或者正在谢这个人，才算：
 * 有人叫「QAQ小汤圆」时，「QAQ小汤圆，晚上好」「恭喜 QAQ 中奖」的留着，「我好难过QAQ」「输了QAQ。小汤圆你别笑」的照样去掉
 */
function named(names, text, at, size) {
  const word = text.slice(at, at + size)
  if (!/[\p{L}\p{N}]/u.test(word)) return false // ^_^ 本来就念不出来
  // 中间隔着的符号不看：名字是「QAQ_小汤圆」，她多半写成「QAQ小汤圆」。前面的字倒过来，好从挨着的那头比
  const letters = s => [...s.replace(/[^\p{L}\p{N}]/gu, '')]
  const beside = (before, after) => [letters(before).reverse(), letters(after)]
  // 隔着句号、逗号的是另一句
  const [before, after] = beside(text.slice(Math.max(0, at - 40), at).split(OTHER).at(-1), text.slice(at + size, at + size + 40).split(OTHER)[0])
  const greeting = GREET.test(text.slice(0, at))
  return names().some(name => {
    for (let i = name.indexOf(word); i >= 0; i = name.indexOf(word, i + 1)) {
      const [a, b] = beside(name.slice(0, i), name.slice(i + size))
      if (greeting || !a.length && !b.length || alike(a, before) || alike(b, after)) return true
    }
    return false
  })
}
/** 不知道有谁在的时候，看前后的字猜是不是名字：「谢谢 QAQ小汤圆」「OwO 这个名字的朋友」 */
const called = (before, after) => GREET.test(before) && /^\p{L}/u.test(after) || /^\s*(?:这个|那个)?(?:名字|昵称|ID|的(?!确))/u.test(after)

// ———— 表情符号 ————

const LETTERS = { '🅰': 'A', '🅱': 'B', '🆎': 'AB', '🅾': 'O', '🆗': 'OK', '🆚': 'VS', '🆕': 'new', '🆒': 'cool', '🆙': 'up', '🆓': 'free', '❗': '！', '❕': '！', '❓': '？', '❔': '？', '‼': '！！', '⁉': '！？', '➕': '+', '➖': '-', '✖': '×', '➗': '÷' }
const LETTER = new RegExp(`(?:${Object.keys(LETTERS).join('|')})\\uFE0F?`, 'gu')
const EMOJI = /(?:\p{RI}{2}|(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F|[♪♫♬♩♡♥❤❣★☆✦✧✨✿❀❁✰❥☀☁☂☃☺☹✌✊✋☕✅✔]|[\u{1F000}-\u{1FAFF}])[\u{1F3FB}-\u{1F3FF}\uFE0F]*(?:\u200D\p{Extended_Pictographic}[\u{1F3FB}-\u{1F3FF}\uFE0F]*)*)/gu

// ———— 网址 ————

const LINK_AT = /(?:https?:\/\/|www\.(?=[a-z\d]))[\w\-.~:/?#[\]@!$&'()*+,;=%]*/iy
/** 网址念不出来，只说是哪个网站。主人自己机器上的地址不说 */
function siteOf(url) {
  try {
    const { hostname } = new URL(/^www\./i.test(url) ? 'http://' + url : url)
    return /\.[a-z]{2,}$/i.test(hostname) && !/\.(?:local|lan|home|internal|localhost|arpa)$/i.test(hostname) ? hostname.replace(/^www\./, '') : ''
  } catch { return '' }
}

// ———— 拆成对的 ————

/**
 * 从 i 开始是不是不能从中间断开的一截：网址、括号、*动作*。是就返回 { kind, end }（end 是它后面那个字），不是返回 undefined。
 * 字还没来全、说不准的，返回 { more: true }；last 是后面没有了。
 */
export function piece(text, i, last = false) {
  const c = text[i]
  const before = text[i - 1] ?? ''
  if ((c === 'h' || c === 'H' || c === 'w' || c === 'W') && !/[\w@.]/.test(before)) {
    if (!last && /^(?:h|ht|htt|https?|https?:\/?|w{1,3}\.?)$/i.test(text.slice(i, i + 8))) return { more: true } // 刚写到「htt」
    LINK_AT.lastIndex = i
    const url = LINK_AT.exec(text)?.[0]
    if (!url) return
    if (i + url.length === text.length && !last) return { more: true }
    return { kind: 'url', end: i + url.replace(/[.,!?;:'"()[\]*]+$/, '').length }
  }
  const kind = c === '(' || c === '（' ? 'round' : c === '[' || c === '【' ? 'square' : c === '*' ? 'star' : undefined
  if (!kind) return
  if (kind === 'round' && /[:;=]-?$/.test(text.slice(Math.max(0, i - 2), i))) { // :( 是哭脸
    if (!last && /^\(*$/.test(text.slice(i + 1))) return { more: true }
    if (/^\(*(?:$|[\s。，！？!?,.])/.test(text.slice(i + 1))) return
  }
  if (kind === 'star') {
    // 3*4、(a+b)*(a-b)、M*A*S*H、**重点**、列表开头的星号，都不是
    if (/[\w*]/.test(before)) return
    if (i + 1 === text.length) return last ? undefined : { more: true }
    if (/[\s*\d(]/.test(text[i + 1])) return
    if (/[)）\]%％]/.test(before) && /^(?:（|[-−－]\d)/.test(text.slice(i + 1, i + 3))) return // （1+2）*（3+4）
  }
  const [open, close] = { round: [/[(（]/, /[)）]/], square: [/[[【]/, /[\]】]/], star: [/$^/, /\*/] }[kind]
  for (let j = i + 1, deep = 1; ; j++) {
    if (j === text.length) return last ? undefined : { more: true }
    if (j - i > FAR || text[j] === '\n') return
    if (open.test(text[j])) deep++
    else if (close.test(text[j]) && --deep === 0) return { kind, end: j + 1 }
  }
}

// 「标题」「提醒」这种小标签，写在方括号里也是要说的
const LABEL = /^(?:重要|注意|公告|通知|提醒|预告|更新|警告|提示|问题|答案|回答|总结|今日|本期|第.{1,4}[章节回集期部关]|.*\d.*)/u

/**
 * 方括号里的、不在她的标记清单上的：当成表情标记（不念），还是正经话。
 * guess：她手里有一套表情标记，写法是 [开心]。这时单独写在一句前后、不认得的，多半是她自己编的表情，也不念。
 * 【末影珍珠】这样的是标题、是名字，照念
 */
function isMark(name, before, after, guess) {
  if (!name) return true
  if (needed(before, after)) return false
  if (acting(name, '', after) || ACT_STAR.test(name) && !/[\p{L}\p{N}]\s*$/u.test(before)) return true
  return guess && [...name].length <= 12 && !LABEL.test(name) && !/[\p{L}\p{N}]\s*$/u.test(before)
}

/** 行首的记号：标题、引用、列表。state.list 是列表数到几了 */
function lineOf(line, state, first) {
  if (/^\s*(?:-{3,}|\*{3,}|_{3,}|`{3,}\w*)\s*$/.test(line)) return ''
  line = line.replace(/^\s*(?:>(?![_.ow]?<|\s*\d)\s?)+/, '').replace(/^\s*#{1,6}\s+/, '')
  const bullet = /^\s*[-*+•·▪◦‣]\s+(?:\[[ xX]\]\s+)?(?=\S)/.exec(line)
  const pause = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u.test(line) ? '，' : ', '
  const comma = first ? '' : pause
  if (bullet) return comma + line.slice(bullet[0].length)
  // 号码照念：观众可能要照号码投票。只有接着上一个数的才算列表，「42. 没想到吧」不是
  const item = /^\s*(?:(\d{1,2})(?:[.．](?!\d)(?![a-z])|[)）])|(\d)\uFE0F?\u20E3)\s*(?=[^\s\d])/iu.exec(line)
  const n = item && Number(item[1] ?? item[2])
  if (item && (n === 1 || n === state.list + 1)) { state.list = n; return comma + n + pause + line.slice(item[0].length) }
  return line
}

/** 算式里乘号的两边：数、字母、括号，数后面可以有百分号，前面可以有负号。中文的右括号里得是算式，「（重点）*」的不是 */
const TIMES_LEFT = /([\w)\]]|\d[%％°²³]|[(（][\w\s.,+\-−*/×÷=^%()（）]+）)(\s*)$/
const TIMES_RIGHT = /^(\s*)([-−－$¥￥√]{0,2}[\w(（]|\.\d)/
const DIGIT = '\\d一二两三四五六七八九十百千万'
/** 一个数，后面跟着单位。语气词不是单位：「满100分啦~3点见」 */
const UPTO = new RegExp(`([${DIGIT}])\\s?((?:(?![${DIGIT}啊呀啦哦呢吧嘛哟哇了吗的哈嘿])\\p{L}){1,6})\\s*$`, 'u')
const ONTO = new RegExp(`^\\s*(?:第|前|零下)?([${DIGIT}])[${DIGIT}.,:]*\\s?(.*)$`, 'su')
/** 单位不一样、也说得成从几到几的：都是时间，都是长短，都是轻重 */
const MEASURES = ['秒钟?|分钟?|刻钟|个?小时|个?钟头|天|周|个?星期|个?月|年', '毫米|厘米|分米|米|公里|千米', '克|斤|公斤|千克|吨'].map(m => [new RegExp(`^(?:${m})$`), new RegExp(`^(?:${m})`)])
/** 「3个小时~5个小时」「三天~五天」「10分钟~1小时」。「一直~一直」「万岁~万岁」是拉长音，「赢了3把~8点继续」是两句话 */
function ranged(before, after) {
  const [, from, unit] = UPTO.exec(before) ?? []
  const [, to, rest] = ONTO.exec(after) ?? []
  if (!from || !to) return false
  return rest.startsWith(unit) && (/\d/.test(from + to) || from !== to) || MEASURES.some(([whole, start]) => whole.test(unit) && start.test(rest))
}

/** *100*（一百）、*50%* 3 把：前面有一个去掉了的，这一个是和它配对的。后面紧跟着数和字母的不是，「半径*2*3」是在乘 */
const closing = (all, open, at) => open >= 0 && /^[^\s*][^*\n]*(?<!\s)$/.test(all.slice(open + 1, at)) && !/[\w*]/.test(all[at + 1] ?? '')

/** 剩下的排版符号。夹在字母和数中间的是算式、是名字，留着 */
const symbols = (text, star = -1) => text
  // 单独一个 <div> 多半是在说这个词，成对的、换行的才是排版
  .replace(/<(b|i|u|s|em|strong|p|span|div|small|sub|sup|del|ins|mark|code|pre)>([^<>]*)<\/\1>/gi, ' $2 ').replace(/<br\s*\/?>/gi, ' ')
  .replace(/`+/g, '')
  .replace(/\*+/g, (stars, at, all) => {
    const left = all.slice(Math.max(0, at - 60), at)
    const right = all.slice(at + stars.length)
    const open = star
    star = -1
    if (stars === '*' && closing(all, open, at)) return ''
    if (stars === '*' && /(?<![A-Za-z\d])[A-Z]$/.test(left)) return stars // A* 算法
    // 两个以上的多半是加重：「**重点（必看）**3 点开播」，只认紧挨着字母和数的
    const [, a, before] = (stars === '*' ? TIMES_LEFT : /([\w)\]])(\s*)$/).exec(left) ?? []
    const [, after, b] = (stars === '*' ? TIMES_RIGHT : /^(\s*)([\w(]|[-−－]\d)/).exec(right) ?? []
    if (a && b && (!before === !after || /\d/.test(a) && /\d/.test(b))) return stars
    if (stars === '*') star = at
    return ''
  })
  .replace(/_+/g, (bar, at, all) => /[A-Za-z\d]/.test(all[at - 1] ?? '') && /[A-Za-z\d]/.test(all[at + bar.length] ?? '') ? bar : '')
  .replace(/(?<![A-Za-z])#+/g, '')
  .replace(/~+/g, (wave, at, all) => {
    const before = all.slice(Math.max(0, at - 60), at)
    const after = all.slice(at + wave.length).replace(/^\s*[-−－+$¥￥]?(?=\d)/, '')
    const [a, b] = [before.trimEnd().at(-1) ?? '', after.trimStart()[0] ?? '']
    // 3~5 天、周一~周五、~20 人，是从多少到多少、大约多少
    if (wave === '~' && (ranged(before, after) || /[\w一二两三四五六七八九十百千万年月日号点分秒度%％]/.test(a) && /[\w一二两三四五六七八九十百千万周星早上中下晚]/.test(b) || /\d/.test(b) && !/\p{L}/u.test(a))) return wave
    return wave === '~~' ? '' : GAP // 「好呀~那我们开始」，两句别粘在一起；成对的两个是划掉的字
  })
  .replace(/(?<!-|=)>+(?!=)/g, (sign, at, all) => {
    const [before, after] = [all.slice(0, at), all.slice(at + sign.length)]
    // 「胜率（> 60%）」左边没有数，右边有就行
    return /[\p{L}\p{N})）\]%％°℃]\s*$/u.test(before) && /^\s*[\p{L}\p{N}(（\-−－]/u.test(after)
      || /^[-−－]?\d/.test(after) || /[(（:：,，]\s*$/.test(before) && /^\s*[-−－]?\d/.test(after) ? sign : ''
  })

/**
 * 一段她写的 → { text: 念的字, marks: [表情标记] }。
 * cues 是她能用的标记，guess 是不认得的标记要不要猜成标记。
 * state 跨句记着两样：line 这一段是不是从行首开始，list 列表数到几了。
 * asis：主人直接让念的，字一个都不去，只去表情符号和排版。
 * names()：这会儿她可能叫到的人，名字里的 QAQ、T_T 不是颜文字。
 */
export function speakable(raw, { cues = [], guess = false, state = { line: true, list: 0 }, asis = false, names = () => [] } = {}) {
  const marks = []
  // 行首的先弄，不然列表的星号会和后面的配成一对
  const lines = raw.split('\n')
  let source = ''
  for (const [i, line] of lines.entries()) {
    const text = i || state.line ? lineOf(line, state, !/[\p{L}\p{N}]\s*$/u.test(source)) : line
    source += (i && !/^[，,] ?/.test(text) ? '\n' : '') + text
  }
  if (raw.trim()) state.line = /\n\s*$/.test(raw)
  // 写成 [字](网址) 的，念字
  source = source.replace(/!?\[([^\]\n]{0,80})\]\(\s*<?(?:https?:\/\/|www\.|mailto:)[^)\s]*\s*\)/gi, asis ? '$&' : '$1').replace(/<((?:https?:\/\/|www\.)[^<>\s]+)>/gi, '$1')

  let out = ''
  function walk(source) {
    let kept // 上一个照念的方括号到哪儿为止：「【治愈】【温柔】」是一串，后一个也照念
    for (let i = 0; i < source.length;) {
      const found = piece(source, i, true)
      if (!found) { out += source[i++]; continue }
      const whole = source.slice(i, found.end)
      const inside = whole.slice(1, -1)
      const after = source.slice(found.end)
      const act = star => !asis && acting(inside, out, after, star)
      const near = source.slice(0, i)
      i = found.end
      if (found.kind === 'url') out += asis ? whole : siteOf(whole)
      else if (found.kind === 'round') {
        // 光一个「ツ」是在教片假名，两边都有手的才是耸肩：¯\_(ツ)_/¯
        if (isFace(inside) || /^\s*[ツッシ]\s*$/.test(inside) && ARM_LEFT.test(out) && ARM_RIGHT.test(after)) {
          const right = ARM_RIGHT.exec(after)?.[0].length ?? /^(?:[oObmd])(?![\p{L}\p{N}])/u.exec(after)?.[0].length ?? 0
          out = out.replace(right ? HANDS : /$^/, '').replace(ARM_LEFT, '') + GAP
          i += right
        } else if (act()) out += GAP
        else { out += whole[0]; walk(inside); out += whole.at(-1) }
      } else if (found.kind === 'star') { if (act(true)) out += GAP; else walk(inside) }
      // arr[0] 这样紧跟着字母的，是代码
      else if (!cues.includes(inside.trim()) && whole[0] === '[' && /[\w)\]]$/.test(out) && /^[\w:+\-*'"$.,]*$/.test(inside) && !acting(inside, '', after)) out += whole
      // 她能用的标记也可能是在说这个词：「【开心】和【难过】你选哪个」
      else if (cues.includes(inside.trim()) ? !LISTED.test(near) && !PAIRED.test(after) : !asis && kept !== near.length && isMark(inside.trim(), near, after, guess && whole[0] === '[')) { if (inside.trim()) marks.push(inside.trim()) }
      else {
        const joined = /[\p{L}\p{N}]\s*$/u.test(out)
        if (!/[\p{L}\p{N}]$/u.test(out)) out += ' '
        walk(inside)
        if (!joined) out += ' '
        kept = found.end
      }
    }
  }
  walk(source)
  const calling = (all, at, size) => named(names, all, at, size) || called(all.slice(0, at), all.slice(at + size))
  const text = symbols(out
    .replace(BARE, (face, at, all) => calling(all, at, face.length) ? face : GAP).replace(SMILE, GAP)
    .replace(SPELLED, (word, at, all) => asis || TOLD.test(all.slice(0, at)) || calling(all, at, word.length) ? word : GAP)
    .replace(/([\d*#])\uFE0F?\u20E3/gu, '$1')
    .replace(/(?<=[\d一二两三四五六七八九十]\s?)[★☆⭐]\uFE0F?(?![★☆⭐])/gu, '星')
    .replace(/(?<=比(?:了|一)?个大?)(?:[❤♥♡💕💖💗🫶]\uFE0F?)+/gu, '心')
    .replace(/(?<=[选打画按投])(?:[⭕❌✅]\uFE0F?)/gu, x => ({ '⭕': '圈', '❌': '叉', '✅': '勾' })[x[0]])
    // 「我❤️你」「给你💯分」：替的是字
    .replace(/(?<=我(?:们|也|真的|最|好|超)?\s?)[❤♥]\uFE0F?(?=\s?(?:[你您他她它这]|大家|直播|\p{Lu}))/gu, '爱')
    .replace(/(?<=\b(?:I|we)\s?)[❤♥]\uFE0F?(?=\s?(?:you|u|this|it|my|the|\p{Lu}))/giu, ' love ')
    .replace(/💯(?=\s?分)/gu, '100').replace(/🔟/gu, '10')
    .replace(LETTER, x => LETTERS[x.replace('\uFE0F', '')])
    .replace(EMOJI, GAP))
  // 拿掉东西以后两边隔一个空格，免得两句话粘在一起；挨着标点的不用
  return {
    text: text.replace(/\s*\u0001[\s\u0001]*/g, (gap, at, all) => /[。！？…，、；：～”’」』）》】]/.test(all[at - 1] ?? '。') || /[，。！？…、；：,.!?;:”’」』）》】)]/.test(all[at + gap.length] ?? '。') ? '' : ' '),
    marks,
  }
}
