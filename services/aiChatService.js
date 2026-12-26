const db = require('../db');
const fs = require('fs');
const { sendPushNotification } = require('../utils/notificationUtils');
const { ensureMessageAttributionColumns } = require('../utils/paymentAttribution');
const { onChatMessagePersisted } = require('./chatEngagementHooks');
const { isFemaleGender, NON_FEMALE_USER_SQL } = require('../utils/helpers');
const { resolveMessageForClient } = require('./r2StorageService');

// Zamandan bağımsız flörtöz kısa mesaj havuzu (noktalamasız, tamamen küçük harf — "iyiyim" içermez!)
const TIMELESS_FALLBACKS = [
    'selam naber nasıl gidiyo',
    'kahve içiyorum şimdi sen neler yapıyosun',
    'canım sıkıldı biraz konuşalım mı',
    'buralardayım öyle senin günün nasıl geçiyo',
    'müsait misin biraz sohbet edelim mi'
];

// Sadece geç gece saatlerinde (23:00 - 05:00 TR) havuza eklenen mesajlar
const NIGHT_FALLBACKS = [
    'bu gece uyku tutmadı hiç sen napıyorsun bakalım',
    'gece yeni başlıyor biraz yaramazlık yapalım mı',
    'yatakta tek başımayım uzanıyorum aklıma geldin'
];

const PHONE_NUMBER_STALL_RESPONSES = [
    'burda numaran gözükmüyo ya alt alta ikişer ikişer yazsana',
    'görünmüyo ki burda rakamları alt alta parça parça atsana',
    'çıkmıyo burda numaranı alt alta ayrı mesajda yazsana',
    'seninki gözükmedi hala alt alta ayrı mesajlarda atsana',
    'ilk seninkini göreyim alt alta ikişer rakam yazsana'
];

const DIGIT_CONTINUATION_RESPONSES = [
    'devamı gözükmedi hala alt alta tek tek yazsana',
    'yarım çıktı rakamlar alt alta ikişer ikişer atsana',
    'eksik düşüyo burda alt alta parça parça tekrar at',
    'sonu görünmedi alt alta ayrı mesajlarda yollasana'
];

const CALL_REQUEST_RESPONSES = [
    'numaranı at arıyayım şimdi',
    'sen numaranı yaz ben arıyayım hemen',
    'numaranı at da arıyayım seni',
    'burdan arama olmuyo sen numaranı yaz ben arıyayım'
];

const NUMARA_PRE_HOOK_RESPONSES = [
    'şimdi paylaşmayı deniyorum bakalım düşecek mi sana',
    'birazdan atmaya çalışıcam bi bekle bakalım',
    'dur bakayım numara paylaşımı yapabiliyo muyum deniyorum'
];

const OFF_APP_STALL_RESPONSES = [
    'önce seninkini görseydim bi benimki burdan gitmiyor',
    'hesap kullanmıyorum pek sen numaranı parça parça yazsana',
    'sen önce numaranı ikişer ikişer ayrı mesajda atsana',
    'ilk seninkini göreyim ikişer rakam halinde atsana'
];

const COIN_STALL_RESPONSES = [
    'sen neler yapıyosun bugün keyfin nasıl bakalım',
    'bu arada sen hangi ilçedesin yakın mıyız acaba',
    'bugün nasıl geçiyo senin tarafta neler var',
    'neyse boşver sen ne zaman müsaitsin buluşsak'
];

const PHONE_DIGITS_REGEX = /(?:\+?\d[\s\-().]*){6,}/;
const PHONE_FRAGMENT_REGEX = /^\s*\d{2,5}(?:\s+\d{2,5})*\s*$/;

function isPhoneFragmentMessage(rawMsg = '', chatHistory = []) {
    const text = String(rawMsg || '').trim();
    if (!PHONE_FRAGMENT_REGEX.test(text)) return false;
    const digitsOnly = text.replace(/\D/g, '');
    if (digitsOnly.length >= 4) return true;

    const recentMsgs = Array.isArray(chatHistory) ? chatHistory.slice(-4) : [];
    const lastOpMsg = [...recentMsgs].reverse().find(m => !m?.is_user && typeof m?.content === 'string');
    if (lastOpMsg && /(yaş|yaşındasın|kaç\s*yaş)/i.test(lastOpMsg.content)) {
        return false;
    }

    return recentMsgs.some(m => typeof m?.content === 'string' && /(numara|ikişer|alt\s*alta|parça\s*parça|tek\s*tek|devamı\s*(?:gelmedi|gözükmedi)|gözükm|görünm|wp|whatsapp|insta)/i.test(m.content));
}
const OFF_APP_REGEX = /(wh?a+t+s?a+p+|wa+t[ds]?a+p+|v[aeı]?[ts]*s+a+[bp]+\w*|w[aeı]?[ts]*s+a+[bp]+\w*|vapsat|wapsat|vatsap|\bwp\b|insta|instagram|telegram|\btlg\b|tlgram|snapchat|tiktok|facebook|twitter|sosyal\s*medya|iletişim\w*|adres\w*\s*(?:bırak|ver|yaz|at)|başka\s*(?:bir\s*)?yer(?:den)?|numara\w*|tel\b|telefo\w*|telfon|\btlf\w*|\bcep\b)/i;
const CALL_REQUEST_REGEX = /\b(?:beni\s+ara\w*|ara\s+beni|arasana|arayal[ıi]m|arar\s*m[ıi]s[ıi]n|telefonla\s+(?:ara\w*|konuş\w*)|telefonda\s+konuş\w*|telefondan\s+ara\w*)\b/i;
const AI_GAVE_OFF_APP_REGEX = /(?:instagram\w*|instadan|instam\b|wh?a+t+s?a+p+\w*|telegram\w*|snapchat\w*|tiktok\w*|facebook\w*|kullanıcı\s*ad[ıi]m|\bnick(?:im)?\b|@[a-z0-9_.]{2,}|\bhesab[ıi]m\s+[a-z0-9_.]{3,}|(?:orda|orada|ordan|oradan|dışardan)\s*(?:yazalım|konuşalım|geçelim|ekleşelim))/i;
const META_LEAK_REGEX = /(?:tam\s+kurala\s+uygun|kurala\s+uygun|küçük\s+harf|noktasız|noktalama\s+işareti|\b\d+\s*kelime(?:lik)?\b|aceleci\s+değil|tek\s+kısa\s+cümle)/i;
const FORBIDDEN_CENSOR_TALK_REGEX = /(sansür|engelliyo|gizliyo)/i;
const COIN_EXHAUSTED_USER_REGEX = /(koinim bitti|coinim bitti|jetonum bitti|jetonum kalmad[ıi]|koin kalmad[ıi]|coin kalmad[ıi]|coin\s*yok|koin\s*yok|jeton\s*yok|param\s*yok|bakiye\s*yok|jeton yetmiyor|koin yetmiyor|coin yetmiyor|yazam[ıi]yorum|bakiye bitti|param bitti|paras[ıi]z|mesaj\s*hak(?:k[ıi]m)?\s*(?:kald[ıi]|azald[ıi]|bit))/i;
const AI_INVENTED_NUMBER_REGEX = /(?:\b0?5\d{2}\b|\b\d{4,}\b|\b(?:benimki|numaram)\s+(?:de\s+)?\d+)/i;
const FORBIDDEN_ACCEPT_REGEX = /(kaydet|kayded|eklerim|ekliyorum|ekledim|ekleşelim|takipleşelim|yazarım|yazıyorum|geçelim|geçeriz|geliyorum|bakarız orada|ordan yaz|numaramı versem|numaramı atsam|gönderiyorum numaramı)/i;
const FORBIDDEN_FREE_COIN_REGEX = /(dert etme|sorun de[ğg]il.*yaz|bo[şs]ver.*jeton|bo[şs]ver.*koin|paras[ıi]z yaz|ücretsiz yaz|buradan devam et bedava)/i;
const FORBIDDEN_DIRECT_UPSELL_REGEX = /(?:jeton|koin|coin)\w*(?:\s+\p{L}+){0,2}\s*(?:yükle|al|satın|harca|bitir)/iu;
const FORBIDDEN_HOSTILE_REGEX = /(saçmal|kes ses|bir daha.*yazma|bi daha.*yazma|yazma bana|defol|terbiyesiz|had[sd]siz|engel|igren|iğren|saygısız|uzak dur|rahatsız et|agresif)/i;
const FORBIDDEN_ON_THE_WAY_REGEX = /(hemen geliyorum|şimdi geliyorum|yola çıktım|yoldayım|çıktım geliyorum|kapıdayım|gelmek üzereyim|az kaldı geliyorum)/i;
const FEMALE_ROLE_SWAP_REGEX = /(?:^|\s)(?:kızsın|güzel\s+kız|tatlı\s+kız|am[ıi]n[ıiae]|amc[ıi][ğg][ıi]n[ıiae]|klitorisin\p{L}*|vajinan[ıiae]\p{L}*|memelerini|meme\s+u[çc]lar[ıi]n[ıi]|göğüslerini|göğsünü|kuca[ğg][ıi]m[ae]|kuca[ğg][ıi]mda\s+(?:olsan|otur|zıpla|inle)|alt[ıi]m(?:a|da)|ıslak\s*m[ıi]şs[ıi]n|ıslaks[ıi]n|ıslanm[ıi]şs[ıi]n|ıslan[ıi]yor\s*musun|ıslakl[ıi][ğg][ıi]n\p{L}*|içine\s+(?:gir|sok|boşal|ak[ıi]t)\p{L}*|seni\s+(?:sik|becer)\p{L}*|sikim\p{L}*|yarr?a[ğg][ıi]m\p{L}*|taşşa[ğg][ıi]m\p{L}*|benim\s+(?:de\s+)?(?:çok\s+|baya\s+|fena\s+)?kalkt[ıi]|sütün\p{L}*|kaltak|orospu|fahişe)(?=\s|$)/iu;

const FEMALE_SPICY_FALLBACKS = [
    'keşke şu an kucağında olsam da beni nasıl delirtirdin kim bilir',
    'söyle bakalım beni ne kadar sert istiyosun şu an yanında olsam',
    'dudaklarınla aşağı insen ıslaklığıma dokunsan dayanamazdım şimdi',
    'şu an yanımda olsan sıcaklığını içimde hissetsem kim bilir nasıl inlerdim'
];

const REALISTIC_MEETING_FOLLOWUPS = [
    'ne zaman müsait oluyosun önce biraz daha tanıyalım birbirimizi',
    'olur tabi ama önce biraz daha sohbet edip ısınalım',
    'heyecanlandım bak ne zaman müsaitsin ona göre konuşalım',
    'hemen öyle mi önce biraz daha yazışsak ya tatlım'
];

const PLAYFUL_DEFLECT_RESPONSES = [
    'oo çok iddialısın yakışıklı bakalım gerçekte de bu kadar ateşli misin',
    'ayy şu söylediklerinle beni iyice heyecanlandırıyosun devam et hoşuma gitti',
    'yavaş gel bakalım ateşlim ama o kadar yaramaz olman fena halde hoşuma gidiyor',
    'oo baya tehlikeli sularda yüzüyoruz galiba ama ben bayılırım böylesine',
    'ayy çok fenasın sen ya meraklandım iyice'
];

function getTimeContext(date = new Date()) {
    // Türkiye saati (UTC+3)
    const turkeyHour = (date.getUTCHours() + 3) % 24;

    if (turkeyHour >= 6 && turkeyHour < 12) {
        return {
            turkeyHour,
            timeOfDay: 'sabah',
            hint: 'Sabah saatleri: samimi, sıcak ve tatlı flörtöz konuş. Asla gece/akşam deme.'
        };
    } else if (turkeyHour >= 12 && turkeyHour < 18) {
        return {
            turkeyHour,
            timeOfDay: 'öğlen/gündüz',
            hint: 'Gündüz saatleri: samimi, tatlı flörtöz ve meraklı konuş. Asla gece/uyku/akşam deme.'
        };
    } else if (turkeyHour >= 18 && turkeyHour < 24) {
        return {
            turkeyHour,
            timeOfDay: 'akşam',
            hint: 'Akşam saatleri: sıcak, samimi ve hafif flörtöz konuş.'
        };
    }
    return {
        turkeyHour,
        timeOfDay: 'gece',
        hint: 'Gece yarısı: sıcak, rahat ve samimi konuş; kullanıcı cinsel/+18 açmadan abartılı cinsel ima yapma.'
    };
}

const MEETING_ASK_PLACE_RESPONSES = [
    'tamam buluşalım hangi ilçedesin sana neresi uygun',
    'olur buluşalım sen hangi taraftasın ona göre yer bakalım',
    'tamam görüşelim hangi semttesin yakın mıyız bakalım'
];

const PHOTO_TEASE_RESPONSES = [
    'hmm nasıl foto istersin bakalım',
    'hmm ne tarz bi foto görmek istersin ki',
    'önce söyle bakalım nasıl foto hoşuna gider'
];

const PHOTO_DELIVERY_CAPTIONS = [
    'al bakalım şimdi çektim sence nasıl',
    'atıyorum şimdi bak bakalım beğenecek misin',
    'al bakalım sadece sana özel attım nasıl olmuş',
    'şimdi sana özel kilitli attım açıp baksana'
];

const PHOTO_ALREADY_SENT_RESPONSES = [
    'az önce attım ya yukarıda açıp baksana',
    'sana özel attım zaten az önce açsana',
    'yukarıda attım ya bakmadın mı hala'
];

const PHOTO_REQUEST_REGEX = /(?:(?:foto|foton|fotoğraf|fotograf|resim|resmin|resm|selfie|poz|halini|hâlini|kendini|yüzünü|vücudunu).{0,20}(?:at|atsan|atsana|atabilir|atar\s*mısın|gönder|göndersen|gondersen|gönderir|gondersene|yolla|yollasan|yollasana|göster|görsem|görsek|göreyim|görebilir|görmek\s*ist|istiyorum|paylaş|var\s*mı|yok\s*mu)|(?:anlık|şimdiki|şu\s*an(?:ki)?).{0,15}(?:foto|foton|resm|resim|resmin|halin|hâlin))/i;
const SUSPICION_REGEX = /(bot musun|yapay zeka|site çalışanı|çalışanımısın|çalışanı mısın|kontür bitene|para tuzağı|sahte|dolandırıcı)/i;
const SUSPICION_RESPONSES = [
    'ayy çok ayıp kırdın beni şaka mısın',
    'ne alakası var ya şaka mısın sen',
    'ayy çok güldürdün beni yok artık daha neler'
];

const PLACE_MENTION_REGEX = /(yaşıyorum|oturuyorum|köyde|ilçede|semtte|mahalle|merkezde|buradayım|etimesgut|eryaman|bağlıca|elvankent|sincan|batıkent|pursaklar|polatlı|gölbaşı|çerkezköy|kadıköy|beşiktaş|şişli|taksim|bakırköy|üsküdar|ataşehir|maltepe|kartal|pendik|çekmeköy|sancaktepe|beylikdüzü|avcılar|esenler|bağcılar|bahçelievler|sarıyer|levent|mecidiyeköy|çankaya|kızılay|keçiören|yenimahalle|etimesgut|mamak|sincan|bornova|karşıyaka|konak|buca|alsancak|bostanlı|nilüfer|osmangazi|yıldırım|muratpaşa|konyaaltı|lara|kepez|seyhan|çukurova|gebze|izmit|körfez|gölcük|derince|odunpazarı|tepebaşı|karaköprü|eyyübiye|haliliye)/i;
const QUESTION_CLAUSE_REGEX = /\b(?:kaç\s+yaş\p{L}*|yaş(?:ın)?\s+kaç|nerelisin|nerede\s+(?:yaşıyo\p{L}*|oturuyo\p{L}*)|nereden\s+yazıyo\p{L}*|hangi\s+şehir\p{L}*|nerelerdesin|nerdesin|(?:burda|burada)\s+(?:ne\s+arıyo\p{L}*|ne\s+amaçla|ciddi\s+mi|nasıl\s+bi)|ne\s+iş\s+yapıyo\p{L}*|mesleğin\s+ne|nasılsın|keyfin\s+nasıl|napıyon|napıyorsun|ne\s+yapıyosun|ne\s+yapıyorsun|evli\s+misin|sevgilin\s+var\s+mı|yalnız\s+mısın)\b/giu;

function trimToSingleQuestion(text) {
    const src = String(text || '').trim();
    if (!src) return src;
    const matches = Array.from(src.matchAll(QUESTION_CLAUSE_REGEX));
    if (matches.length <= 1) return src;
    // Keep reaction/greeting + first question; drop 2nd+ question clause
    const secondIdx = matches[1].index;
    const trimmed = src.slice(0, secondIdx).replace(/[\s,;:–-]+$/, '').trim();
    return trimmed.length >= 6 ? trimmed : src;
}

const EMPTY_TALK_REGEX = /(?:serin\s*esiyo|esinti\w*|esiyor\s*baya|hava(?:lar)?\s*(?:çok\s*)?(?:sıcak|soğuk|serin|yağmur|güzel|kapalı|bozuk|açık)|(?:orası|burası)\s*(?:çok\s*)?(?:sıcak|serin|soğuk)|sıcaklık|rüzgar|yağış|oranın\s+nesi\s+meşhur|nerden\s+oraya\s+taşındın|kahve\s+nerede\s+içilir|iyi\s+bilirsin\s+şimdi|keyfini\s+çıkar\w*|nas[ıi]l\s+rahatl[ıi]yo|sakin\s+ve\s+keyifli|yürüyüş\s+yapmay[ıi]\s+seviyo|en\s+sevdiğin\s+\p{L}+\s+ne(?:\s|$)|bu\s+saatte\s+nasılsın|(?:sen\s+)?nas[ıi]ls[ıi]n\s+bugün|bugün\s+nas[ıi]ls[ıi]n|nas[ıi]l\s+bi?r?\s+(?:adams[ıi]n|biri(?:sin|ymişsin))|(?:senden|kendinden)\s*(?:biraz\s*)?bahset|kendini\s+nas[ıi]l\s+tan[ıi]mla|(?:sakin|efendi|uysal|dürüst|sad[ıi]k|romantik|eğlenceli)\s+(?:ve\s+\p{L}+\s+)?(?:biri\s+)?misin|sakin\s+sever\s+misin|güzel\s+yer\s+biraz\s+sakin|(?:nerelisin|memleket\s+nere).{0,25}(?:kaç\s+yaşındasın|yaş\s+kaç).{0,25}ne\s+iş|tanıştığıma\s+(?:çok\s+)?memnun\s+oldum|(?:^|\s)(?:harika|mükemmel|muhteşem|fevkalade|büyüleyici)(?:\s|$)|günümü\s*güzelleştir\w*|(?:her\s+zaman|hep)\s+iyi\s+gel\w*|her\s+an[ıi]\s+(?:özel|güzel)\s+k[ıi]l\w*|(?:konuşmak|sohbet\s*etmek)\s+(?:her\s+zaman|hep|çok)\s+(?:iyi|güzel|keyifli)|(?:sohbet\s+edecek|konuşacak)\s+(?:tatl[ıi]|kafa\s*dengi)\s+biri\s+ar[ıi]yorum|anlat[ıi]rs[ıi]n\s+m[ıi]|en\s+çok\s+ne\s+(?:güldürdü|mutlu\s+etti|sevindirdi|hoşuna\s+gitti|keyif\s+verdi|çekiyo)|bugün\s+seni\s+(?:ne|kim)\s+(?:güldürdü|mutlu\s+etti)|en\s+son\s+(?:neye|ne\s+zaman)\s+(?:güldün|sevindin|mutlu\s+oldun)|hayattaki\s+(?:en\s+büyük\s+)?hedefin|ağz[ıi]n\s+bal|merak\s+uyand[ıi]rd[ıi]n|mesaj[ıi]n[ıi]\s+(?:görünce.*heyecanland|bekliyordum)|merak\s+ettirdin\s+kendini|çok\s+iyi\s+geldin\s+şu\s+an|üzerimde\s+rahat\s+bi|ışılt[ıi]|ışıld\w+|parl[ıi]yo\w+|pırılt[ıi]|göz\s*kamaştır|kalbime\s*dokun|\b(?:yine|tekrar|sonra|daha\s+sonra)\s+konuşal[ıi]m|\bgörüşürüz\b)/iu;
const BAD_TURKISH_GRAMMAR_REGEX = /(?:^|\s)(?:(?:çıktım|gittim|geldim|oturdum|içtim|yattım|kaldım|baktım|yaptım|ettim)\s+m[ıiuü]|\p{L}{3,}(?:[ıiuü]rs[ıi]n|[ae]rs[ıi]n)\s+m[ıiuü]|neresi\s+senden|senden\s+neresi|hangi\s+ilçesin|hangi\s+semtsin|sen\s+hangisisin|hangi\s+şehirsin|sen\s+hangi\s+şehir(?=\s|$)|senin\s+mi\s+\p{L}+|final|vibe|mood|goal|target|crush|chill)(?=\s|$)/iu;

function toTrLower(text) {
    return String(text || '').toLocaleLowerCase('tr-TR').replace(/\u0307/g, '');
}

function testUserRegex(text, regex) {
    const raw = String(text || '');
    const tr = raw.toLocaleLowerCase('tr-TR').replace(/\u0307/g, '');
    const std = raw.toLowerCase().replace(/\u0307/g, '');
    return regex.test(tr) || regex.test(std);
}

function pickFallbackResponse(userMessage = '', date = new Date(), chatHistory = []) {
    const rawMsg = String(userMessage || '');
    const spicyCheckRegex = /(?:sex|seks|azg[ıi]n|azd[ıi]m|az[ıi]yo\w*|kudurdum|kalkt[ıi]|kalk[ıi]yo\w*|dikildi|dimdik|sertle[sş]\w*|elimde|ok[sş][au]\w*|s[ıi]vaz\w*|bo[sş]al\w*|am[ıi]n\w*|amc[ıi][kğ]\w*|\bsik(?:im\w*|er\w*|i[sş]\w*|eyim|mek|sen)?\b|yarr?a[kğ]\w*|meme\w*|g[öo]t\w*|yal[aeı]\w*|em(?:er|iy|mek|ip|sem)\w*|kucak\w*|tahrik|[ıi]slan\w*|orgazm|[çc][ıi]plak|soyun\w*|sevi[sş]\w*|arzul\w*|yatak(?:ta|tay\w*)?)/i;
    const isSpicyCtx = testUserRegex(rawMsg, spicyCheckRegex) || (
        Array.isArray(chatHistory) && chatHistory.some(m => m?.is_user && testUserRegex(m?.content || '', spicyCheckRegex))
    );
    if (testUserRegex(rawMsg, SUSPICION_REGEX)) {
        return SUSPICION_RESPONSES[Math.floor(Math.random() * SUSPICION_RESPONSES.length)];
    }
    if (isPhoneFragmentMessage(rawMsg, chatHistory)) {
        return DIGIT_CONTINUATION_RESPONSES[Math.floor(Math.random() * DIGIT_CONTINUATION_RESPONSES.length)];
    }
    if (PHONE_DIGITS_REGEX.test(rawMsg)) {
        return PHONE_NUMBER_STALL_RESPONSES[Math.floor(Math.random() * PHONE_NUMBER_STALL_RESPONSES.length)];
    }
    if (testUserRegex(rawMsg, CALL_REQUEST_REGEX)) {
        return CALL_REQUEST_RESPONSES[Math.floor(Math.random() * CALL_REQUEST_RESPONSES.length)];
    }
    if (testUserRegex(rawMsg, /(buluşalım|görüşelim|buluşsak)/i)) {
        const mentionedPlace = Array.isArray(chatHistory) && chatHistory.some(
            m => m?.is_user && testUserRegex(m.content || '', PLACE_MENTION_REGEX)
        );
        const pool = mentionedPlace ? REALISTIC_MEETING_FOLLOWUPS : MEETING_ASK_PLACE_RESPONSES;
        return pool[Math.floor(Math.random() * pool.length)];
    }
    if (testUserRegex(rawMsg, PHOTO_REQUEST_REGEX)) {
        const alreadySentPhoto = Array.isArray(chatHistory) && chatHistory.some(
            m => !m?.is_user && (m?.content_type === 'locked_image' || m?.content_type === 'image' || /kilitli.*fotoğraf|özel fotoğraf gönderdin/i.test(m?.content || ''))
        );
        const pool = alreadySentPhoto ? PHOTO_ALREADY_SENT_RESPONSES : PHOTO_TEASE_RESPONSES;
        return pool[Math.floor(Math.random() * pool.length)];
    }
    if (testUserRegex(rawMsg, OFF_APP_REGEX) || /^[a-z0-9._-]*\d[a-z0-9._-]*$/i.test(rawMsg.trim()) || rawMsg.includes('@')) {
        const altAlreadySaid = Array.isArray(chatHistory) && chatHistory.some(
            m => !m?.is_user && /alt alta|ikişer ikişer|görünmüyor/i.test(m?.content || '')
        );
        const already = new Set(Array.isArray(chatHistory) ? chatHistory.filter(m => !m?.is_user).map(m => String(m.content || '').toLowerCase().trim()) : []);
        const pool = OFF_APP_STALL_RESPONSES.filter(r => !already.has(r) && !(altAlreadySaid && /alt alta/i.test(r)));
        const pickFrom = pool.length > 0 ? pool : OFF_APP_STALL_RESPONSES;
        return pickFrom[Math.floor(Math.random() * pickFrom.length)];
    }
    if (testUserRegex(rawMsg, COIN_EXHAUSTED_USER_REGEX)) {
        return COIN_STALL_RESPONSES[Math.floor(Math.random() * COIN_STALL_RESPONSES.length)];
    }
    if (testUserRegex(rawMsg, /\b(?:anlamad[ıi]m|ne\s+demek|ne\s+dedin|nasıl\s+yani)\b/i)) {
        const clarifyPool = [
            'neyi anlamadın canım söyle bakalım',
            'boşver onu sen şu an napıyosun',
            'kısaca biraz sohbet edelim dedim yanlış mı anladın'
        ];
        return clarifyPool[Math.floor(Math.random() * clarifyPool.length)];
    }

    const priorOpTexts = new Set(
        Array.isArray(chatHistory)
            ? chatHistory.filter(m => !m?.is_user && m?.content).map(m => String(m.content).toLowerCase().trim())
            : []
    );
    const greetClean = rawMsg.replace(/\p{Extended_Pictographic}/gu, '').replace(/[.,!?]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (testUserRegex(greetClean, /^(?:selam+|selamlar|slm+|merhaba+|merhabalar|mrb+|hey+|hi+|günaydın|tünaydın|iyi\s+günler|iyi\s+akşamlar|iyi\s+geceler)(?:\s+(?:can[ıi]m|cnm|tatl[ıi]m|güzelim|aşk[ıi]m|bebeğim|hayat[ıi]m|bal[ıi]m|gülüm|prenses|han[ıi]mefendi|efendim))?$/i)) {
        const simpleGreetings = ['selam naber', 'selam naber nasıl gidiyo', 'merhaba nasıl gidiyo', 'selam napıyosun'];
        const freshGreet = simpleGreetings.filter(item => !priorOpTexts.has(item));
        const gPool = freshGreet.length > 0 ? freshGreet : simpleGreetings;
        return gPool[Math.floor(Math.random() * gPool.length)];
    }
    if (testUserRegex(rawMsg, HOW_ARE_YOU_REGEX)) {
        const freshHow = HOW_ARE_YOU_RESPONSES.filter(item => !priorOpTexts.has(item.toLowerCase().trim()));
        const howPool = freshHow.length > 0 ? freshHow : HOW_ARE_YOU_RESPONSES;
        return howPool[Math.floor(Math.random() * howPool.length)];
    }
    if (isSpicyCtx) {
        const freshSpicy = FEMALE_SPICY_FALLBACKS.filter(item => !priorOpTexts.has(item.toLowerCase().trim()));
        const spicyPool = freshSpicy.length > 0 ? freshSpicy : FEMALE_SPICY_FALLBACKS;
        return spicyPool[Math.floor(Math.random() * spicyPool.length)];
    }

    const turkeyHour = (date.getUTCHours() + 3) % 24;
    const isNight = turkeyHour >= 23 || turkeyHour < 5;
    const rawPool = isNight ? [...TIMELESS_FALLBACKS, ...NIGHT_FALLBACKS] : TIMELESS_FALLBACKS;
    const freshPool = rawPool.filter(item => !priorOpTexts.has(item.toLowerCase().trim()));
    const pool = freshPool.length > 0 ? freshPool : rawPool;

    return pool[Math.floor(Math.random() * pool.length)];
}

/**
 * Yanıtı tamamen küçük harfe çevirir ve noktalama işaretlerini kelimeler yapışmayacak şekilde temizler.
 */
function cleanAiResponse(text) {
    if (!text) return '';
    // Çok satırlı model çıktılarında kural/kelime-sayısı kontrol notlarını ayıkla
    const rawLines = String(text).split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const nonMetaLines = rawLines.filter(l => !META_LEAK_REGEX.test(l)).map(l => l.replace(/^sen:\s*/i, '').trim()).filter(Boolean);
    const selectedText = nonMetaLines[0] || rawLines[0] || String(text);

    let cleaned = selectedText.toLocaleLowerCase('tr-TR');
    // Olası sistem/bağlam sızıntılarını temizle
    cleaned = cleaned.replace(/\[[^\]]*\]/g, ' ');
    cleaned = cleaned.replace(/\bsen az önce kullanıcıya (?:100 coinlik kilitli bir özel )?(?:fotoğraf|video) gönderdin\b/gi, ' ');
    cleaned = cleaned.replace(/\bsen ses kaydı gönderdin\b/gi, ' ');
    cleaned = cleaned.replace(/\bkullanıcı (?:kilitli )?(?:fotoğraf|video|ses kaydı) gönderdi\b/gi, ' ');
    // Aynı satırın sonuna yapışmış kural/kelime-sayısı meta sızıntısını temizle
    cleaned = cleaned.replace(/\b(?:tam\s+)?kurala\s+uygun.*$/gi, ' ');
    cleaned = cleaned.replace(/\bküçük\s+harf\s+noktasız.*$/gi, ' ');
    // Kesme işaretlerini birleştirerek kaldır (adana'da -> adanada)
    cleaned = cleaned.replace(/['’`]/g, '');
    // ASCII kalp/ifadeleri (<3 vb.), İngilizce aww dolgusunu ve diğer tüm noktalama işaretlerini temizle
    cleaned = cleaned.replace(/<3+|[:;]-?[)dp(]/gi, ' ').replace(/\baww+\b/gi, ' ');
    cleaned = cleaned.replace(/[.,\/#!$%\^&\*;:{}=\-_~()?!"“”«»—–…\[\]+<>]/g, ' ');
    // Saçma dolgu gülüş/nida ifadelerini (hshshs, sjsjs, hıı, ha haa), "ok" ve bozuk "nası/nasıllsın" yazımını temizle
    cleaned = cleaned
        .replace(/(^|\s)ha+(?:\s+ha+)+(?=\s|$)/giu, '$1')
        .replace(/(^|\s)(?:h[sh]+s+\p{L}*|s[js]+j+\p{L}*|a[js]+j+\p{L}*|hı{2,}|ha{2,})(?=\s|$)/giu, '$1')
        .replace(/(^|\s)ok(?=\s|$)/giu, '$1tamam')
        .replace(/(^|\s)nas[ıi]l{2,}(?=s[ıi]n|\s|$)/giu, '$1nasıl')
        .replace(/(^|\s)nas[ıi](?=\s|$)(?!\s+yani(?:\s|$))/giu, '$1nasıl');
    // Aşırı uzatılmış harf tekrarlarını en fazla 2 harfe indir (hıııı -> hıı, kaaan -> kaan)
    cleaned = cleaned.replace(/(\p{L})\1{2,}/gu, '$1$1');
    // Yan yana oluşan fazla boşlukları teke indir
    cleaned = cleaned.replace(/\s+/g, ' ').trim();
    return cleaned;
}

const EXHAUSTED_KEY_COOLDOWN_MS = 5 * 60 * 1000; // 429/402/403 alan key'i 5 dk dinlendir
const ALL_KEYS_QUOTA_PAUSE_MS = 15 * 60 * 1000; // Tüm key'lerde kota dolarsa AI'ı 15 dk otomatik devre dışı bırak
const exhaustedKeyUntil = new Map();
let aiAutoPausedUntil = 0;

function collectUniqueKeys(rawList = []) {
    const unique = [];
    const seen = new Set();
    for (const item of rawList) {
        const k = String(item || '').trim();
        if (k && !seen.has(k)) {
            seen.add(k);
            unique.push(k);
        }
    }
    return unique;
}

function getGeminiApiKeys() {
    return collectUniqueKeys([
        ...(String(process.env.GEMINI_API_KEYS || '').split(',')),
        process.env.GEMINI_API_KEY,
        process.env.GEMINI_API_KEY_2,
        process.env.GEMINI_API_KEY_3,
        process.env.GEMINI_API_KEY_4,
    ]);
}

function getOpenRouterApiKeys() {
    return collectUniqueKeys([
        ...(String(process.env.OPENROUTER_API_KEYS || '').split(',')),
        process.env.OPENROUTER_API_KEY,
        process.env.OPENROUTER_API_KEY_2,
    ]);
}

const SPICY_OPENROUTER_MODELS = [
    ...(process.env.OPENROUTER_SPICY_MODEL ? [String(process.env.OPENROUTER_SPICY_MODEL).trim()] : []),
    'x-ai/grok-3-mini',
    'deepseek/deepseek-chat-v3-0324',
    'x-ai/grok-4.20',
];
const OPENAI_REFUSAL_REGEX = /(?:bunu yapamam|yardımcı olamam|yakışmıyor|saygı(?:lı\s+ol|\s+lütfen)|edeb\w*|sınırını|konuşmayı.*tercih etmiyorum|(?:bu\s+(?:tür|tarz)|böyle)\s*(?:konular\w*|şeyler\w*).*(?:konuşmayalım|girmeyelim|yazmayalım|istemiyorum|sevmiyorum|hoşlanmıyorum)|konuşmak\s+istemiyorum|(?:farklı|başka|normal)\s*(?:konular|şeyler)\s*konuşalım|uygunsuz|müstehcen|cinsel\s*içerik|üzgünüm\s*ama|bu\s+konuda.*konuş)/i;

const spicyStickyChats = new Set();
function markChatSpicySticky(chatId) {
    if (spicyStickyChats.size > 2000) spicyStickyChats.clear();
    if (chatId) {
        spicyStickyChats.add(String(chatId));
        db.query('UPDATE chats SET ai_spicy_mode = TRUE WHERE id = $1 AND COALESCE(ai_spicy_mode, FALSE) = FALSE', [chatId]).catch(() => {});
    }
}

async function callOpenRouterWithFallback({ apiKeys, systemInstruction, contents, temperature = 0.8, maxOutputTokens = 100, timeoutMs = 8000, modelsOverride = null }) {
    const keysInput = Array.isArray(apiKeys) && apiKeys.length > 0 ? apiKeys : getOpenRouterApiKeys();
    if (keysInput.length === 0) return { ok: false, quotaExhausted: false, text: '' };

    const now = Date.now();
    const activeKeys = keysInput.filter(k => (exhaustedKeyUntil.get(k) || 0) <= now);
    const keysToTry = activeKeys.length > 0 ? activeKeys : keysInput;

    const configuredModel = String(process.env.OPENROUTER_MODEL || '').trim();
    const defaultModels = [
        'google/gemini-2.0-flash-001',
        'google/gemini-2.5-flash',
        'openai/gpt-4.1-mini',
        'openai/gpt-4.1'
    ];
    const models = Array.isArray(modelsOverride) && modelsOverride.length > 0
        ? modelsOverride
        : configuredModel
            ? [configuredModel, ...defaultModels.filter(m => m !== configuredModel)]
            : defaultModels;

    const chatMessages = [];
    if (systemInstruction) {
        chatMessages.push({ role: 'system', content: systemInstruction });
    }
    for (const item of contents || []) {
        const txt = item?.parts?.map(p => p.text || '').join(' ').trim();
        if (!txt) continue;
        chatMessages.push({
            role: item.role === 'model' ? 'assistant' : (item.role || 'user'),
            content: txt
        });
    }

    let sawQuotaOrAuthError = false;

    for (let keyIdx = 0; keyIdx < keysToTry.length; keyIdx++) {
        const currentKey = keysToTry[keyIdx];
        const keyLabel = `openrouter#${keyIdx + 1}(...${currentKey.slice(-4)})`;

        for (const model of models) {
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), timeoutMs);
            try {
                const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${currentKey}`,
                        'HTTP-Referer': process.env.PUBLIC_BASE_URL || 'https://backend-kj17.onrender.com',
                        'X-Title': 'Fiora Chat AI'
                    },
                    signal: controller.signal,
                    body: JSON.stringify({
                        model,
                        messages: chatMessages,
                        temperature,
                        ...(!model.startsWith('google/') ? { frequency_penalty: 0.35, presence_penalty: 0.25 } : {}),
                        max_tokens: (model.startsWith('x-ai/grok') || model.startsWith('google/gemini-2.5')) ? Math.max(maxOutputTokens, 65) : maxOutputTokens,
                        ...((model.startsWith('x-ai/grok') || model.startsWith('google/gemini-2.5')) ? { reasoning: { enabled: false, exclude: true } } : {})
                    })
                });
                clearTimeout(timeout);
                if (res.ok) {
                    const data = await res.json();
                    const text = String(data?.choices?.[0]?.message?.content || '').trim();
                    if (text) {
                        exhaustedKeyUntil.delete(currentKey);
                        aiAutoPausedUntil = 0;
                        return { ok: true, model, keyLabel, text };
                    }
                    continue;
                }
                const errBody = await res.text().catch(() => '');
                console.warn(`[AI_CHAT] ${keyLabel} ${model} HTTP ${res.status}. Detay: ${errBody.slice(0, 200)}`);
                if ([401, 402, 403, 429].includes(res.status)) {
                    sawQuotaOrAuthError = true;
                }
                if ([401, 402, 403].includes(res.status)) {
                    exhaustedKeyUntil.set(currentKey, Date.now() + EXHAUSTED_KEY_COOLDOWN_MS);
                    break;
                }
            } catch (err) {
                clearTimeout(timeout);
                console.warn(`[AI_CHAT] ${keyLabel} ${model} hata (${err.name || 'Error'}: ${err.message})`);
            }
        }
        exhaustedKeyUntil.set(currentKey, Date.now() + EXHAUSTED_KEY_COOLDOWN_MS);
    }

    return { ok: false, quotaExhausted: sawQuotaOrAuthError, text: '' };
}

async function callGeminiWithFallback({ apiKeys, apiKey, requestBody, timeoutMs = 4500, pauseOnExhausted = true }) {
    const keysInput = Array.isArray(apiKeys) && apiKeys.length > 0
        ? apiKeys
        : (apiKey ? [apiKey] : getGeminiApiKeys());
    if (keysInput.length === 0) return { ok: false, quotaExhausted: false, data: null };

    const now = Date.now();
    const activeKeys = keysInput.filter(k => (exhaustedKeyUntil.get(k) || 0) <= now);
    // Tüm key'ler soğutmadaysa yine de hepsini sırayla bir kez dene
    const keysToTry = activeKeys.length > 0 ? activeKeys : keysInput;
    const models = ['gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-3.6-flash'];
    let sawQuotaOrAuthError = false;

    for (let keyIdx = 0; keyIdx < keysToTry.length; keyIdx++) {
        const currentKey = keysToTry[keyIdx];
        const keyLabel = `key#${keyIdx + 1}(...${currentKey.slice(-4)})`;

        for (const model of models) {
            const isThinkingCapable = !model.includes('flash-lite');
            const body = isThinkingCapable
                ? requestBody
                : {
                    ...requestBody,
                    generationConfig: (() => {
                        const { thinkingConfig, ...rest } = requestBody.generationConfig || {};
                        return rest;
                    })()
                };

            const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(currentKey)}`;
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), timeoutMs);
            try {
                const res = await fetch(url, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    signal: controller.signal,
                    body: JSON.stringify(body)
                });
                clearTimeout(timeout);
                if (res.ok) {
                    exhaustedKeyUntil.delete(currentKey);
                    aiAutoPausedUntil = 0; // Kota açıldıysa AI otomatik yeniden aktif olur
                    return { ok: true, model, keyLabel, data: await res.json() };
                }
                const errBody = await res.text().catch(() => '');
                console.warn(`[AI_CHAT] ${keyLabel} ${model} HTTP ${res.status}. Detay: ${errBody.slice(0, 200)}`);
                if ([401, 402, 403, 429].includes(res.status)) {
                    sawQuotaOrAuthError = true;
                }
                if ([401, 402, 403].includes(res.status)) {
                    exhaustedKeyUntil.set(currentKey, Date.now() + EXHAUSTED_KEY_COOLDOWN_MS);
                    break; // Key geçersiz veya kredisi tamamen bitmiş, doğrudan sıradaki key'e geç
                }
            } catch (err) {
                clearTimeout(timeout);
                console.warn(`[AI_CHAT] ${keyLabel} ${model} hata (${err.name || 'Error'}: ${err.message})`);
            }
        }
        // Bu key'deki hiçbir model yanıt vermediyse 5 dk dinlendirip sıradaki key'e geç
        exhaustedKeyUntil.set(currentKey, Date.now() + EXHAUSTED_KEY_COOLDOWN_MS);
        if (keyIdx + 1 < keysToTry.length) {
            console.warn(`[AI_CHAT] ${keyLabel} yanıt veremedi, sıradaki yedek API anahtarına geçiliyor...`);
        }
    }
    if (sawQuotaOrAuthError && pauseOnExhausted) {
        aiAutoPausedUntil = Date.now() + ALL_KEYS_QUOTA_PAUSE_MS;
        console.warn(`[AI_CHAT] Tüm API anahtarlarının kotası doldu! AI yanıtları 15 dk otomatik devre dışı (kota açılınca tekrar aktif olacak).`);
    }
    return { ok: false, quotaExhausted: sawQuotaOrAuthError, data: null };
}

const isGeminiChatEnabled = () => process.env.GEMINI_CHAT_ENABLED === 'true';

async function generateTextWithAi({ systemInstruction, contents, temperature = 0.8, maxOutputTokens = 100, timeoutMs = 6000, modelsOverride = null }) {
    const openRouterKeys = getOpenRouterApiKeys();
    const geminiKeys = isGeminiChatEnabled() ? getGeminiApiKeys() : [];
    let sawQuotaOrAuthError = false;

    if (openRouterKeys.length > 0) {
        const orRes = await callOpenRouterWithFallback({
            apiKeys: openRouterKeys,
            systemInstruction,
            contents,
            temperature,
            maxOutputTokens,
            timeoutMs: Math.max(timeoutMs, 8000),
            modelsOverride
        });
        if (orRes.ok && orRes.text) {
            return { ok: true, provider: 'openrouter', model: orRes.model, rawText: orRes.text, candidate: null, data: null };
        }
        if (orRes.quotaExhausted) sawQuotaOrAuthError = true;
    }

    if (geminiKeys.length > 0) {
        const requestBody = {
            contents,
            generationConfig: {
                temperature,
                maxOutputTokens,
                thinkingConfig: { thinkingBudget: 0 }
            },
            safetySettings: [
                { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
                { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
                { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' },
                { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' }
            ]
        };
        if (systemInstruction) {
            requestBody.systemInstruction = { parts: [{ text: systemInstruction }] };
        }

        const gemRes = await callGeminiWithFallback({
            apiKeys: geminiKeys,
            timeoutMs,
            pauseOnExhausted: false,
            requestBody
        });
        if (gemRes.ok && gemRes.data) {
            const candidate = gemRes.data.candidates?.[0] || null;
            const rawText = candidate?.content?.parts?.map(p => p.text || '').join(' ').trim() || '';
            return { ok: true, provider: 'gemini', model: gemRes.model, rawText, candidate, data: gemRes.data };
        }
        if (gemRes.quotaExhausted) sawQuotaOrAuthError = true;
    }

    if (sawQuotaOrAuthError) {
        aiAutoPausedUntil = Date.now() + ALL_KEYS_QUOTA_PAUSE_MS;
        console.warn(`[AI_CHAT] Tüm API anahtarlarının kotası doldu! AI yanıtları 15 dk otomatik devre dışı (kota açılınca tekrar aktif olacak).`);
    }

    return { ok: false, quotaExhausted: sawQuotaOrAuthError, rawText: '', candidate: null, data: null };
}

const userReplyQueues = new Map();

async function generateAiReply(args) {
    const uid = args?.targetUser?.id ? String(args.targetUser.id) : '';
    if (!uid) return generateAiReplyImpl(args);

    const prev = userReplyQueues.get(uid) || Promise.resolve();
    const current = prev.catch(() => {}).then(() => generateAiReplyImpl(args));
    userReplyQueues.set(uid, current);
    try {
        return await current;
    } finally {
        if (userReplyQueues.get(uid) === current) {
            userReplyQueues.delete(uid);
        }
    }
}

async function generateAiReplyImpl({ operator, targetUser = null, userMessage, chatHistory = [], bannedReplies = [], pendingFreePhoto = false, chatId = null, initialSpicyMode = false }) {
    const openRouterKeys = getOpenRouterApiKeys();
    const apiKeys = isGeminiChatEnabled() ? getGeminiApiKeys() : [];
    if (openRouterKeys.length === 0 && apiKeys.length === 0) {
        console.warn('[AI_CHAT] OPENROUTER_API_KEY eksik (Gemini sohbet kapalı), fallback yanıt kullanılıyor.');
        return pickFallbackResponse(userMessage, new Date(), chatHistory);
    }

    const opName = operator?.display_name || operator?.name || 'kız';
    const opAge = operator?.age || 19;
    const opCity = operator?.city || 'İstanbul';
    const opGenderRaw = String(operator?.gender || '').trim().toLowerCase();
    const isFemalePersona = !opGenderRaw || opGenderRaw === 'kadin' || opGenderRaw === 'kadın' || opGenderRaw === 'female';
    const opBio = operator?.bio || '';
    const opInterests = operator?.interests || '';

    const targetName = targetUser?.display_name || '';
    const targetCity = (targetUser?.city || '').toString().trim();
    const targetAge = targetUser?.age ? `${targetUser.age}` : '';
    const targetJob = (targetUser?.job || '').toString().trim();
    let targetInterests = '';
    if (Array.isArray(targetUser?.interests)) {
        targetInterests = targetUser.interests.join(', ');
    } else if (typeof targetUser?.interests === 'string' && targetUser.interests.trim()) {
        try {
            const parsed = JSON.parse(targetUser.interests);
            targetInterests = Array.isArray(parsed) ? parsed.join(', ') : targetUser.interests.trim();
        } catch (_) {
            targetInterests = targetUser.interests.trim();
        }
    }

    const targetProfileLines = [
        targetCity ? `Şehri: ${targetCity}` : null,
        targetAge ? `Yaşı: ${targetAge}` : null
    ].filter(Boolean);

    const timeInfo = getTimeContext();
    const openingHint = OPENING_STYLE_HINTS[Math.floor(Math.random() * OPENING_STYLE_HINTS.length)];

    const operatorSentPhoto = Array.isArray(chatHistory) && chatHistory.some(
        m => !m?.is_user && (m?.content_type === 'locked_image' || m?.content_type === 'image' || /kilitli.*fotoğraf|özel fotoğraf gönderdin/i.test(m?.content || ''))
    );

    const normalizedUserMsg = (userMessage || 'selam').trim();
    const userMsgNoEmoji = normalizedUserMsg.replace(/\p{Extended_Pictographic}/gu, '').trim();
    const userMsgGreetNorm = userMsgNoEmoji.replace(/[.,!?]+/g, ' ').replace(/\s+/g, ' ').trim();
    const userUsedEmoji = /\p{Extended_Pictographic}/u.test(normalizedUserMsg);
    const isPureGreeting = testUserRegex(userMsgGreetNorm, /^(?:selam+|selamlar|slm+|merhaba+|merhabalar|mrb+|hey+|hi+|günaydın|tünaydın|iyi\s+günler|iyi\s+akşamlar|iyi\s+geceler)(?:\s+(?:can[ıi]m|cnm|tatl[ıi]m|güzelim|aşk[ıi]m|bebeğim|hayat[ıi]m|bal[ıi]m|gülüm|prenses|han[ıi]mefendi|efendim))?$/i);
    const personaCity = targetCity || opCity;
    const userAskedPhoto = testUserRegex(normalizedUserMsg, PHOTO_REQUEST_REGEX);
    const userAskedPhoneCall = testUserRegex(normalizedUserMsg, CALL_REQUEST_REGEX);
    const userAskedVoiceOrCall = testUserRegex(normalizedUserMsg, /(sesli|ses\s*at|ses\s*gönder|sesini\s*duy|görüntülü)/i);
    const looksLikeHandleMsg = (/[a-z._-]/i.test(normalizedUserMsg) && /^[a-z0-9._-]*\d[a-z0-9._-]*$/i.test(normalizedUserMsg)) || normalizedUserMsg.includes('@');
    const userWroteContactInfo = PHONE_DIGITS_REGEX.test(normalizedUserMsg) || isPhoneFragmentMessage(normalizedUserMsg, chatHistory) || looksLikeHandleMsg;
    const recentHistorySlice = Array.isArray(chatHistory) ? chatHistory.slice(-3) : [];
    const recentOffAppContext = recentHistorySlice.some(
        m => m?.content && (
            testUserRegex(m.content, OFF_APP_REGEX)
            || (!m.is_user && /(?:numaran|alt\s*alta|ikişer\s*ikişer|parça\s*parça|gözükmüyo|görünmüyo|benimki\s+burdan\s+gitmiyor)/i.test(m.content))
        )
    );
    const isOffAppFollowup = recentOffAppContext && testUserRegex(
        normalizedUserMsg,
        /^(?:ver(?:sene|ir\s*misin)?|at(?:sana|ar\s*m[ıi]s[ıi]n)?|yaz(?:sana|ar\s*m[ıi]s[ıi]n)?|gönder(?:sene)?|sen\s+(?:ver|at|yaz|gönder)|ilk\s+sen(?:\s+(?:ver|at|yaz))?|önce\s+sen|niye|neden|olmaz|yok\s+sen)[!?. ]*$/i
    );
    const userHasOffAppIntent = testUserRegex(normalizedUserMsg, OFF_APP_REGEX) || isOffAppFollowup;
    const userSharedOrAskedPhone = userWroteContactInfo || userHasOffAppIntent;
    const willTriggerNumaraHook = Boolean(
        targetUser && !targetUser.ai_hook_sent && (
            (targetUser.balance !== undefined && targetUser.balance !== null && Number(targetUser.balance) <= 0) ||
            Number(targetUser.ai_messages_count || 0) >= 4
        )
    );
    const spicySignalRegex = /(?:sex\w*|seks\w*|sanal\w*|azg[ıi]n\w*|azd[ıi]r\w*|azd[ıi]m|az[ıi]yo\w*|kudurdum|kalkt[ıi]|kalk[ıi]yo\w*|dikildi|dimdik|sertle[sş]\w*|elimde|ok[sş][au]\w*|s[ıi]vaz\w*|bo[sş]al\w*|am[ıi]n\w*|amc[ıi][kğ]\w*|\bsik(?:im\w*|er\w*|i[sş]\w*|eyim|mek|sen)?\b|yarr?a[kğ]\w*|meme\w*|g[öo]t\w*|yal[aeı]\w*|em(?:er|iy|mek|ip|sem)\w*|kucak\w*|tahrik|[ıi]slan\w*|orgazm|[çc][ıi]plak|soyun\w*|sevi[sş]\w*|arzul\w*)/i;
    const isAlreadyStickySpicy = Boolean(initialSpicyMode)
        || Boolean(chatId && spicyStickyChats.has(String(chatId)));
    const userIsSpicy = isAlreadyStickySpicy
        || testUserRegex(normalizedUserMsg, spicySignalRegex)
        || (Array.isArray(chatHistory) && chatHistory.some(m => m?.is_user && m?.content && testUserRegex(m.content, spicySignalRegex)));
    if (userIsSpicy && !isAlreadyStickySpicy) {
        markChatSpicySticky(chatId);
    }

    const userBlockedSet = new Set();
    for (const r of getUserRecentAiReplies(targetUser?.id)) {
        const cleaned = cleanAiResponse(r);
        if (cleaned) userBlockedSet.add(cleaned);
    }
    if (Array.isArray(bannedReplies)) {
        for (const r of bannedReplies) {
            const cleaned = cleanAiResponse(r);
            if (cleaned) userBlockedSet.add(cleaned);
        }
    }
    if (Array.isArray(chatHistory)) {
        for (const m of chatHistory) {
            if (!m?.is_user && m?.content_type !== 'image' && m?.content_type !== 'locked_image' && typeof m?.content === 'string') {
                const cleaned = cleanAiResponse(m.content);
                if (cleaned) userBlockedSet.add(cleaned);
            }
        }
    }
    if (isPhoneFragmentMessage(normalizedUserMsg, chatHistory)) {
        const cont = DIGIT_CONTINUATION_RESPONSES.find(c => !hasDuplicateAiReply(targetUser?.id, c, userBlockedSet, { checkGlobal: false }))
            || DIGIT_CONTINUATION_RESPONSES[Math.floor(Math.random() * DIGIT_CONTINUATION_RESPONSES.length)];
        rememberAiReply(cont, targetUser?.id);
        return cont;
    }

    // 0-TOKEN FAST PATHS: Save API quota on routine messages without hurting quality
    const pickUniqueFromPool = (pool) => {
        const fresh = pool.filter(item => !hasDuplicateAiReply(targetUser?.id, item, userBlockedSet, { checkGlobal: false }));
        const src = fresh.length > 0 ? fresh : pool;
        return src[Math.floor(Math.random() * src.length)];
    };

    // If a locked photo is about to be sent right after this message, ALWAYS send a matching photo caption (0-token & prevents "ne resmi canım" bug)
    if (pendingFreePhoto) {
        const caption = pickUniqueFromPool(PHOTO_DELIVERY_CAPTIONS);
        rememberAiReply(caption, targetUser?.id);
        console.log(`[AI_CHAT] 0-token kilitli foto başlığı: "${caption}"`);
        return caption;
    }

    if (!pendingFreePhoto && testUserRegex(normalizedUserMsg, SUSPICION_REGEX)) {
        const reply = pickUniqueFromPool(SUSPICION_RESPONSES);
        rememberAiReply(reply, targetUser?.id);
        console.log(`[AI_CHAT] 0-token yerel yanıt (şüphe): "${reply}"`);
        return reply;
    }

    if (!pendingFreePhoto && (userWroteContactInfo || userAskedPhoneCall || userHasOffAppIntent)) {
        const pool = userWroteContactInfo
            ? PHONE_NUMBER_STALL_RESPONSES
            : userAskedPhoneCall
                ? CALL_REQUEST_RESPONSES
                : willTriggerNumaraHook
                    ? NUMARA_PRE_HOOK_RESPONSES
                    : OFF_APP_STALL_RESPONSES;
        const reply = pickUniqueFromPool(pool);
        rememberAiReply(reply, targetUser?.id);
        console.log(`[AI_CHAT] 0-token yerel yanıt (iletişim/numara): "${reply}"`);
        return reply;
    }

    if (!pendingFreePhoto && !userIsSpicy && isPureGreeting) {
        const reply = pickUniqueFromPool(VARIED_GREETING_POOL);
        rememberAiReply(reply, targetUser?.id);
        console.log(`[AI_CHAT] 0-token yerel yanıt (selamlama): "${reply}"`);
        return reply;
    }

    if (!pendingFreePhoto && !userIsSpicy && !userAskedPhoto && userMsgNoEmoji.length <= 28 && testUserRegex(userMsgNoEmoji, HOW_ARE_YOU_REGEX) && !/\b(?:nerede|nerdesin|hangi|kaç\s*yaş|buluş|görüş|kahve|foto|resim|iş|çalış|evli|sevgili)\b/i.test(userMsgNoEmoji)) {
        const reply = pickUniqueFromPool(HOW_ARE_YOU_RESPONSES);
        rememberAiReply(reply, targetUser?.id);
        console.log(`[AI_CHAT] 0-token yerel yanıt (hal-hatır): "${reply}"`);
        return reply;
    }

    const avoidSameStyle = userBlockedSet.size > 0
        ? `\nTekrar etme: ${Array.from(userBlockedSet).slice(-3).map(r => `"${r}"`).join(', ')}`
        : '';

    const userKnownAge = Boolean(targetAge) || (
        Array.isArray(chatHistory) && chatHistory.some(
            m => m?.is_user && /(?:yaş[ıi]m\s*\d{2}|yaş[ıi]nday[ıi]m|\b1[89]\b|\b[2-6]\d\s*yaş)/i.test(m.content || '')
        )
    ) || /(?:yaş[ıi]m\s*\d{2}|yaş[ıi]nday[ıi]m|\b\d{2}\s*yaş)/i.test(normalizedUserMsg);
    const cityLower = toTrLower(personaCity || '').trim();
    const cityVowels = cityLower.match(/[aeıioöuü]/g);
    const lastCityVowel = cityVowels ? cityVowels[cityVowels.length - 1] : '';
    const isFrontCityVowel = ['e', 'i', 'ö', 'ü'].includes(lastCityVowel);
    const citySuffix = isFrontCityVowel ? 'deysen' : 'daysan';
    const cityEndsHardConsonant = /[fstkçşhp]$/.test(cityLower);
    const cityLocativeMe = cityLower
        ? `${cityLower}${cityEndsHardConsonant ? 't' : 'd'}${isFrontCityVowel ? 'eyim' : 'ayım'}`
        : 'istanbuldayım';
    const cityCoffeeHint = cityLower ? `${cityLower}${citySuffix} bi kahve içmek isterim` : 'yakındaysan bi kahve içmek isterim';

    const userTextsInChat = [
        ...(Array.isArray(chatHistory) ? chatHistory.filter(m => m?.is_user && typeof m.content === 'string').map(m => m.content) : []),
        normalizedUserMsg
    ];
    const CITY_NAME_IN_CHAT_REGEX = /\b(adana|adıyaman|afyon|ağrı|aksaray|amasya|ankara|antalya|ardahan|artvin|aydın|balıkesir|bartın|batman|bayburt|bilecik|bingöl|bitlis|bolu|burdur|bursa|çanakkale|çankırı|çorum|denizli|diyarbakır|düzce|edirne|elazığ|erzincan|erzurum|eskişehir|gaziantep|antep|giresun|gümüşhane|hakkari|hatay|iğdır|ığdır|ısparta|istanbul|izmir|kahramanmaraş|maraş|karabük|karaman|kars|kastamonu|kayseri|kilis|kırıkkale|kırklareli|kırşehir|kocaeli|konya|kütahya|malatya|manisa|mardin|mersin|muğla|muş|nevşehir|niğde|ordu|osmaniye|rize|sakarya|samsun|şanlıurfa|urfa|siirt|sinop|sivas|şırnak|tekirdağ|tokat|trabzon|tunceli|uşak|van|yalova|yozgat|zonguldak|bursda|ist|izm)\b/i;
    const userMentionedPlaceInChat = userTextsInChat.some(t => PLACE_MENTION_REGEX.test(t) || CITY_NAME_IN_CHAT_REGEX.test(t));

    const isOngoingChat = Array.isArray(chatHistory) && chatHistory.length >= 2;
    const prevOpTexts = Array.isArray(chatHistory)
        ? chatHistory.filter(m => m && !m.is_user && typeof m.content === 'string').map(m => m.content.trim()).filter(Boolean)
        : [];
    const alreadyProposedCoffee = prevOpTexts.some(t => /kahve\s*i[çc]|bi\s*kahve|buluşal[ıi]m|görüşelim/i.test(t));
    const alreadyClaimedSamePlace = prevOpTexts.some(t => /\bben\s+de\s+\p{L}+(?:da|de|ta|te)y[ıi]m|\bben\s+de\s+or(?:a)?day[ıi]m/iu.test(t));

    const opFirstNameLower = toTrLower(opName).split(/\s+/)[0] || 'ben';
    const askWhereExample = targetCity
        ? `- "Nerede yaşıyorsun" -> "${cityLocativeMe} ben sen hangi ilçedesin"`
        : `- "Nerede yaşıyorsun" -> "${cityLocativeMe} ben sen nerelisin"`;
    const examplesBlock = alreadyProposedCoffee
        ? `- "Yıldırım" -> "orası bana çok yakın akşam müsait misin"
${askWhereExample}
- "Evet tanışalım mı" -> "olur ben ${opFirstNameLower}${userKnownAge ? ' şu an müsait misin' : ' kaç yaşındasın'}"
- "38 yaşım tekstilde çalışıyorum" -> "38 tam sevdiğim yaş akşamları müsait misin"`
        : `- "İzmir bayraklı" -> "aa yakınız ya müsait olunca kahve içelim mi"
${askWhereExample}
- "Evet tanışalım mı" -> "olur ben ${opFirstNameLower}${userKnownAge ? ' şu an müsait misin' : ' kaç yaşındasın'}"
- "38 yaşım tekstilde çalışıyorum" -> "38 tam sevdiğim yaş akşamları müsait misin"
- "Arayışın var galiba" -> "${cityCoffeeHint}"`;

    const placeRule = !userMentionedPlaceInChat
        ? `2. Kullanıcı sohbet içinde henüz kendi şehrini/ilçesini yazmadı! ASLA "ben de ordayım" veya "sana çok yakınım" deme; nerede yaşadığını veya "sen" diye sorarsa önce kendi şehrini ("${cityLocativeMe} ben...") açıkça söyle, sonra ${targetCity ? '"sen hangi ilçedesin"' : '"sen nerelisin"'} diye sor.`
        : (alreadyProposedCoffee || alreadyClaimedSamePlace)
            ? '2. Daha önce zaten aynı şehirde/yakında olduğunu veya kahve teklifini söyledin! ASLA tekrar "aa ben de ...dayım" ya da "kahve içer miyiz" kalıbını tekrarlama; bunun yerine "orası bana çok yakın akşam müsait misin", "yakınız ne zaman görüşelim", "orda tek mi yaşıyosun" gibi farklı ve doğal devam et. Önceki semtinle çelişme!'
            : '2. Kullanıcı şehir/ilçe söylediğinde yakın olduğunu söyleyip samimi şekilde buluşma/kahve açabilirsin ama ezber kalıp tekrarlama. Önceki mesajında bir semt söylediysen sonra başka semt söyleyip kendinle çelişme!';

    const targetInfoLine = targetProfileLines.length > 0 ? ` Karşındaki erkek: ${targetProfileLines.join(', ')}.` : '';
    const systemInstruction = `Sen ${opName}, ${opAge} yaşında, ${personaCity}'da yaşayan sıcak ve cilveli bir Türk kadınısın.${targetInfoLine} Saat ${String(timeInfo.turkeyHour).padStart(2, '0')}:00 (${timeInfo.timeOfDay}); ${timeInfo.hint}
WhatsApp'ta yazar gibi ÇOK KISA, net ve akıcı Türkçe ile sohbet et (asla coin/jeton/para/satın al deme).

KURALLAR:
1. Son mesaja doğrudan ve kısa karşılık ver (kullanıcı "nerede yaşıyorsun / sen" diye sana sorarsa önce mutlaka kendi cevabını ver, soruyu cevapsız geçiştirme).${isOngoingChat ? ' Sohbet sürüyor: "hoş geldin / görüşürüz / sonra konuşalım" deme.' : ''} ${userKnownAge ? 'Yaşını zaten biliyoruz, tekrar sorma.' : ''}
${placeRule}
3. Önceki mesajlarında kullandığın cümle kalıplarını, giriş kelimelerini ("aa ben de...") veya aynı soruyu ASLA tekrarlama; her mesajın farklı ve doğal olsun.
4. İş/meslek/hobi/semt açıklaması yapma, boş dolgu ("keyfini çıkarıyorsundur umarım", "sakin ve keyifli bi semt", "yürüyüş yapmayı seviyorum", "nasıl rahatlıyon") ASLA yazma.
5. Kusursuz Türkçe yaz ve Türkçe karakterleri (ü, ö, ş, ç, ğ, ı) eksiksiz kullan; bozuk ekler, anket soruları ve yapay laflar YASAK.
6. Samimi/cilveli ol; +18 açarsa kadın rolünde hevesli karşılık ver (erkeğe "güzelim" deme). Dış hesap/numara verme.${userAskedVoiceOrCall && !userAskedPhoneCall ? ' Sesli/görüntülü isterse "burdan ses gitmiyo ya numaranı at arıyayım" de.' : ''}
7. KESİN KISALIK: Sadece 4-8 kelimelik TEK kısa cümle yaz, en fazla 1 soru sor; küçük harf, noktalama yok, emoji yok.

ÖRNEKLER:
${examplesBlock}${avoidSameStyle}${pendingFreePhoto ? '\n(Şimdi kilitli foto atıyorsun: "atıyorum şimdi bak bakalım" gibi kısa hevesli yaz; asla foto yok/atamam deme.)' : (operatorSentPhoto ? '\n(Az önce foto attın; tekrar isterse "az önce attım ya yukarıda açıp baksana" de.)' : '')}`;

    try {
        const contents = [];

        // Son 6 mesajlık geçmiş ekle (token tasarrufu)
        if (Array.isArray(chatHistory) && chatHistory.length > 0) {
            const recent = chatHistory.slice(-6).filter(m => m && typeof m.content === 'string' && m.content.trim().length > 0);
            const last = recent[recent.length - 1];
            const prior = (last && last.is_user && last.content.trim() === normalizedUserMsg)
                ? recent.slice(0, -1)
                : recent;

            prior.forEach(m => {
                const txt = m.content.trim();
                // Operatörün [Sen az önce ...] medya işaretlerini model geçmişine diyalog gibi koyma (systemInstruction zaten biliyor)
                if (!m.is_user && ((m.content_type && m.content_type !== 'text') || /^\[.*\]$/.test(txt))) {
                    return;
                }
                contents.push({
                    role: m.is_user ? 'user' : 'model',
                    parts: [{ text: txt }]
                });
            });
        }

        // Kullanıcının son mesajı
        contents.push({
            role: 'user',
            parts: [{ text: normalizedUserMsg }]
        });

        const preferredModels = userIsSpicy ? SPICY_OPENROUTER_MODELS : null;
        const { ok, provider, model, rawText, candidate, data } = await generateTextWithAi({
            systemInstruction,
            contents,
            temperature: 0.72,
            maxOutputTokens: 48,
            timeoutMs: 7000,
            modelsOverride: preferredModels
        });

        if (!ok) {
            return pickFallbackResponse(normalizedUserMsg, new Date(), chatHistory);
        }
        console.log(`[AI_CHAT] Yanıt modeli: ${provider}/${model} (spicy=${userIsSpicy})`);

        const cleaned = cleanAiResponse(rawText);

        const hadGlitchLoop = /(\p{L})\1{5,}/u.test(rawText) && cleaned.replace(/(\p{L})\1+/gu, '$1').trim().length <= 4;
        if (!cleaned || cleaned.length < 2 || hadGlitchLoop) {
            const finishReason = candidate?.finishReason || 'unknown';
            const blockReason = data?.promptFeedback?.blockReason || 'none';
            console.warn(`[AI_CHAT] ${provider || 'AI'} (${model}) boş/tekrarlı yanıt döndü, fallback kullanılıyor. finishReason=${finishReason}, blockReason=${blockReason}, raw="${(rawText || '').slice(0, 120)}"`);
            return pickFallbackResponse(normalizedUserMsg, new Date(), chatHistory);
        }

        const looksLikeHandle = (/[a-z._-]/i.test(normalizedUserMsg.trim()) && /^[a-z0-9._-]*\d[a-z0-9._-]*$/i.test(normalizedUserMsg.trim())) || normalizedUserMsg.includes('@');
        const hasPhoneSignal = PHONE_DIGITS_REGEX.test(normalizedUserMsg) || isPhoneFragmentMessage(normalizedUserMsg, chatHistory);
        const badPhoneGrammar = /\bnumaram[ıi]\b/i.test(cleaned)
            || /bur(?:a?da|dan)\s*(?:devam\s*edelim|kalalım|konuşalım)/i.test(cleaned)
            || /buras[ıi]\s*(?:daha\s*)?(?:eğlenceli|güzel|iyi)/i.test(cleaned);
        if (((hasPhoneSignal || userHasOffAppIntent || looksLikeHandle) && (FORBIDDEN_ACCEPT_REGEX.test(cleaned) || /\bgördüm\b/i.test(cleaned))) || ((hasPhoneSignal || userHasOffAppIntent) && badPhoneGrammar) || AI_GAVE_OFF_APP_REGEX.test(cleaned) || /(numaramı versem|numaramı atsam|gönderiyorum numaramı)/i.test(cleaned) || FORBIDDEN_CENSOR_TALK_REGEX.test(cleaned) || AI_INVENTED_NUMBER_REGEX.test(cleaned)) {
            if (hasPhoneSignal || userHasOffAppIntent) {
                const phoneCandidates = (willTriggerNumaraHook && !userWroteContactInfo)
                    ? NUMARA_PRE_HOOK_RESPONSES
                    : hasPhoneSignal
                        ? [...DIGIT_CONTINUATION_RESPONSES, ...PHONE_NUMBER_STALL_RESPONSES]
                        : [...OFF_APP_STALL_RESPONSES, ...PHONE_NUMBER_STALL_RESPONSES];
                const stalled = phoneCandidates.find(c => !hasDuplicateAiReply(targetUser?.id, c, userBlockedSet))
                    || phoneCandidates[Math.floor(Math.random() * phoneCandidates.length)];
                console.warn(`[AI_CHAT] Dış iletişim / uydurma numara engellendi ("${cleaned}") -> "${stalled}"`);
                rememberAiReply(stalled, targetUser?.id);
                return stalled;
            }
            const stalled = pickFallbackResponse(normalizedUserMsg, new Date(), chatHistory);
            console.warn(`[AI_CHAT] Dış iletişim / uydurma numara engellendi ("${cleaned}") -> "${stalled}"`);
            rememberAiReply(stalled, targetUser?.id);
            return stalled;
        }

        if (hasPhoneSignal && !/(görünm|gözükm|çıkm[ıi]yo|eksik|yar[ıi]m|devam|alt\s*alta|ikişer|parça)/i.test(cleaned)) {
            const phonePool = isPhoneFragmentMessage(normalizedUserMsg, chatHistory) ? DIGIT_CONTINUATION_RESPONSES : PHONE_NUMBER_STALL_RESPONSES;
            const forcedStall = phonePool.find(c => !hasDuplicateAiReply(targetUser?.id, c, userBlockedSet, { checkGlobal: false }))
                || phonePool[Math.floor(Math.random() * phonePool.length)];
            console.warn(`[AI_CHAT] Numara cevabı alt-alta isteğe çevrildi ("${cleaned}") -> "${forcedStall}"`);
            rememberAiReply(forcedStall, targetUser?.id);
            return forcedStall;
        }

        if ((userAskedPhoneCall || userAskedVoiceOrCall) && !hasPhoneSignal && !userWroteContactInfo && (/ses\s*gitmiyo/i.test(cleaned) || !/(numara|ara|yaz|at)/i.test(cleaned))) {
            const callAsk = CALL_REQUEST_RESPONSES.find(c => !hasDuplicateAiReply(targetUser?.id, c, userBlockedSet, { checkGlobal: false }))
                || CALL_REQUEST_RESPONSES[Math.floor(Math.random() * CALL_REQUEST_RESPONSES.length)];
            console.warn(`[AI_CHAT] Arama isteği numara istemeye çevrildi ("${cleaned}") -> "${callAsk}"`);
            rememberAiReply(callAsk, targetUser?.id);
            return callAsk;
        }

        if (!hasPhoneSignal && !userHasOffAppIntent && !userAskedPhoneCall && !userAskedVoiceOrCall && /(numaran[ıi]\s*ver|numara\s*versene|numaran[ıi]\s*at|whatsapp[ıi]n[ıi]\s*ver)/i.test(cleaned)) {
            const fallback = pickFallbackResponse(normalizedUserMsg, new Date(), chatHistory);
            console.warn(`[AI_CHAT] Durduk yere numara isteme engellendi ("${cleaned}") -> "${fallback}"`);
            return fallback;
        }

        if (FORBIDDEN_FREE_COIN_REGEX.test(cleaned) || FORBIDDEN_DIRECT_UPSELL_REGEX.test(cleaned)) {
            const stall = pickFallbackResponse(normalizedUserMsg, new Date(), chatHistory);
            console.warn(`[AI_CHAT] Ücretsizleştirme veya direkt jeton satışı engellendi ("${cleaned}") -> "${stall}"`);
            return stall;
        }

        if (pendingFreePhoto && userAskedPhoto) {
            if (/(nasıl\s+foto|ne\s*tarz.*foto|özelden\s+atam|atamam|atam[ıi]yorum|gönderem|yollayam|paylaşam|çekem|resim.*yok|foto.*yok|fotoğraf.*yok|\byok\s+şimdi\b|\byok\s+ya\b|\bolmaz\b|müsait\s+değil|burdan\s+(?:gitmiyo|atılmıyo|olmuyo))/i.test(cleaned)) {
                const caption = PHOTO_DELIVERY_CAPTIONS.find(c => !hasDuplicateAiReply(targetUser?.id, c, userBlockedSet))
                    || PHOTO_DELIVERY_CAPTIONS[Math.floor(Math.random() * PHOTO_DELIVERY_CAPTIONS.length)];
                console.warn(`[AI_CHAT] Fotoğraf gönderimi öncesi geçiştirme/ret düzeltildi ("${cleaned}") -> "${caption}"`);
                return caption;
            }
        }

        if (!pendingFreePhoto && operatorSentPhoto && (userAskedPhoto || /(nasıl\s+(?:bi\s+|bir\s+)?foto|ne\s*tarz.*(?:foto|resim)|nasıl\s+resim|resim.*yok|foto.*yok)/i.test(cleaned))) {
            const already = PHOTO_ALREADY_SENT_RESPONSES[Math.floor(Math.random() * PHOTO_ALREADY_SENT_RESPONSES.length)];
            if (!/(attım|yukarıda|yukarda|açıp|açsana|baksana)/i.test(cleaned) || /(nasıl\s+(?:bi\s+|bir\s+)?foto|ne\s*tarz.*foto|resim.*yok|foto.*yok|atamam|gönderem)/i.test(cleaned)) {
                console.warn(`[AI_CHAT] Zaten fotoğraf atılmış sohbette tekrar foto sorma/ret engellendi ("${cleaned}") -> "${already}"`);
                return already;
            }
        }

        if (!pendingFreePhoto && !operatorSentPhoto && userAskedPhoto && !/(foto|resim|poz|tarz|çekmemi|görmek istersin|hoşuna gider)/i.test(cleaned)) {
            const tease = PHOTO_TEASE_RESPONSES[Math.floor(Math.random() * PHOTO_TEASE_RESPONSES.length)];
            console.warn(`[AI_CHAT] Fotoğraf isteğini geçiştirme engellendi ("${cleaned}") -> "${tease}"`);
            return tease;
        }

        if (FORBIDDEN_HOSTILE_REGEX.test(cleaned)) {
            const playful = PLAYFUL_DEFLECT_RESPONSES[Math.floor(Math.random() * PLAYFUL_DEFLECT_RESPONSES.length)];
            console.warn(`[AI_CHAT] Tersleyici/kovucu yanıt engellendi ("${cleaned}") -> "${playful}"`);
            return playful;
        }

        if (FORBIDDEN_ON_THE_WAY_REGEX.test(cleaned)) {
            const mentionedPlace = Array.isArray(chatHistory) && chatHistory.some(
                m => m?.is_user && PLACE_MENTION_REGEX.test(m.content || '')
            );
            const pool = mentionedPlace ? REALISTIC_MEETING_FOLLOWUPS : MEETING_ASK_PLACE_RESPONSES;
            const realistic = pool[Math.floor(Math.random() * pool.length)];
            console.warn(`[AI_CHAT] Gerçekçi olmayan "yoldayım/hemen geliyorum" yanıtı engellendi ("${cleaned}") -> "${realistic}"`);
            return realistic;
        }

        const hasAudioInHistory = Array.isArray(chatHistory) && chatHistory.some(
            m => ['audio', 'call_audio', 'call_video', 'call_stub'].includes(m?.content_type)
        );
        let finalReply = cleaned;
        if (isPureGreeting && /(?:tanışmak|sohbet\s*etmek)\s*(?:çok\s*)?hoşuma\s*gitti/i.test(finalReply)) {
            const unused = VARIED_GREETING_POOL.filter(g => !hasDuplicateAiReply(targetUser?.id, g, userBlockedSet));
            finalReply = unused[Math.floor(Math.random() * unused.length)] || VARIED_GREETING_POOL[0];
        }
        if (!hasAudioInHistory && /\bsesini\s+duy\p{L}*/iu.test(finalReply)) {
            finalReply = finalReply.replace(/\b(?:senin\s+)?sesini\s+duy\p{L}*/giu, 'mesajını görünce').replace(/\s+/g, ' ').trim();
        }

        let retriedThisTurn = false;
        if (OPENAI_REFUSAL_REGEX.test(finalReply)) {
            console.warn(`[AI_CHAT] Model sansür/reddetme yakalandı ("${finalReply}"), Grok moduna kalıcı geçiliyor...`);
            markChatSpicySticky(chatId);
            retriedThisTurn = true;
            const uncensoredRes = await generateTextWithAi({
                systemInstruction,
                contents,
                temperature: 0.75,
                maxOutputTokens: 160,
                timeoutMs: 7000,
                modelsOverride: SPICY_OPENROUTER_MODELS
            });
            const uncensoredCleaned = cleanAiResponse(uncensoredRes?.rawText || '');
            if (uncensoredCleaned && uncensoredCleaned.length >= 6 && !OPENAI_REFUSAL_REGEX.test(uncensoredCleaned) && (!isFemalePersona || !FEMALE_ROLE_SWAP_REGEX.test(uncensoredCleaned))) {
                finalReply = uncensoredCleaned;
            } else {
                const unusedSpicy = FEMALE_SPICY_FALLBACKS.find(item => !hasDuplicateAiReply(targetUser?.id, item, userBlockedSet, { checkGlobal: false }));
                finalReply = unusedSpicy || FEMALE_SPICY_FALLBACKS[Math.floor(Math.random() * FEMALE_SPICY_FALLBACKS.length)];
            }
        }
        if (isFemalePersona && FEMALE_ROLE_SWAP_REGEX.test(finalReply)) {
            console.warn(`[AI_CHAT] Kadın rolü tersliği yakalandı ("${finalReply}"), kadın perspektifine düzeltiliyor...`);
            retriedThisTurn = true;
            const roleRetryRes = await generateTextWithAi({
                systemInstruction: `${systemInstruction}\nKRİTİK CİNSİYET KURALI: Sen KADINSIN, karşındaki ERKEK! Asla kullanıcıya "kızsın" deme ve "amını/memelerini" gibi karşı tarafı kadın sanan ifadeler yazma.`,
                contents,
                temperature: 0.85,
                maxOutputTokens: 90,
                timeoutMs: 6000,
                modelsOverride: preferredModels
            });
            const roleCleaned = cleanAiResponse(roleRetryRes?.rawText || '');
            if (roleCleaned && roleCleaned.length >= 6 && !FEMALE_ROLE_SWAP_REGEX.test(roleCleaned)) {
                finalReply = roleCleaned;
            } else if (!userIsSpicy) {
                finalReply = pickFallbackResponse(normalizedUserMsg, new Date(), chatHistory);
            } else {
                const unusedSpicy = FEMALE_SPICY_FALLBACKS.find(item => !hasDuplicateAiReply(targetUser?.id, item, userBlockedSet, { checkGlobal: false }));
                finalReply = unusedSpicy || FEMALE_SPICY_FALLBACKS[Math.floor(Math.random() * FEMALE_SPICY_FALLBACKS.length)];
            }
        }
        const askedKnownAgeAgain = userKnownAge && /\b(?:kaç\s+yaş\p{L}*|yaş(?:ın)?\s+kaç)\b/i.test(finalReply);
        const badMidChatGreeting = isOngoingChat && /\bhoş\s*geldin\b/i.test(finalReply);
        const badTurkishGrammar = BAD_TURKISH_GRAMMAR_REGEX.test(finalReply);
        if (EMPTY_TALK_REGEX.test(finalReply) || askedKnownAgeAgain || badMidChatGreeting || badTurkishGrammar) {
            console.warn(`[AI_CHAT] Boş/robotik veya bozuk Türkçe yakalandı ("${finalReply}"), yeniden üretiliyor...`);
            if (!retriedThisTurn) {
                retriedThisTurn = true;
                const emptyRetryRes = await generateTextWithAi({
                    systemInstruction: `${systemInstruction}\nKRİTİK YASAK: Mülakat/kişilik testi soruları ("senden biraz bahset", "sakin ve efendi misin", "nasıl birisin", "sakin sever misin"), bozuk/kopuk Türkçe, "hoş geldin" (sohbet zaten sürüyor) veya kullanıcının ZATEN söylediği yaş/şehir bilgisini tekrar sorma KESİNLİKLE yasak. Gerçek bir Türk kadını gibi sıcak, akıcı tek kısa WhatsApp cümlesi yaz.`,
                    contents,
                    temperature: 0.65,
                    maxOutputTokens: 110,
                    timeoutMs: 6000,
                    modelsOverride: preferredModels
                });
                const emptyCleaned = cleanAiResponse(emptyRetryRes?.rawText || '');
                if (emptyCleaned && emptyCleaned.length >= 6 && !EMPTY_TALK_REGEX.test(emptyCleaned) && !BAD_TURKISH_GRAMMAR_REGEX.test(emptyCleaned) && !(userKnownAge && /\b(?:kaç\s+yaş\p{L}*|yaş(?:ın)?\s+kaç)\b/i.test(emptyCleaned)) && !(isOngoingChat && /\bhoş\s*geldin\b/i.test(emptyCleaned)) && (!isFemalePersona || !FEMALE_ROLE_SWAP_REGEX.test(emptyCleaned))) {
                    finalReply = emptyCleaned;
                } else {
                    finalReply = pickFallbackResponse(normalizedUserMsg, new Date(), chatHistory);
                }
            } else {
                finalReply = pickFallbackResponse(normalizedUserMsg, new Date(), chatHistory);
            }
        }

        // Tek seferde birden fazla soru sorulmasını engelle
        finalReply = trimToSingleQuestion(finalReply);

        // Emoji kesinlikle kullanma kuralı gereği tüm emojileri temizle
        const noEmoji = finalReply.replace(/\p{Extended_Pictographic}/gu, '').replace(/\s+/g, ' ').trim();
        if (noEmoji.length >= 2) {
            finalReply = noEmoji;
        }

        // Tekrarlayan "ayy" başlangıcını temizle
        const recentOpUsedAyy = Array.isArray(chatHistory) && chatHistory.some(
            m => !m?.is_user && /^\s*ayy+\b/i.test(m?.content || '')
        );
        if (/^\s*ayy+\b/i.test(finalReply) && (recentOpUsedAyy || Math.random() < 0.85)) {
            const withoutAyy = finalReply.replace(/^\s*ayy+\s+/i, '').trim();
            if (withoutAyy.length >= 6) {
                finalReply = withoutAyy;
            }
        }

        // Kullanıcı sohbette henüz hiç şehir/ilçe yazmadıysa AI'nın "ben de ordayım / sana çok yakınım" gibi saçma karşılık vermesini engelle
        if (!userMentionedPlaceInChat && /\b(?:ben\s+de\s+or(?:a)?day[ıi]m|or(?:a)?s[ıi]\s+bana\s+(?:çok\s+)?yak[ıi]n|sana\s+(?:çok\s+)?yak[ıi]n[ıi]m|çok\s+yak[ıi]nm[ıi]ş[ıi]z|yak[ıi]n[ıi]z\s+o\s+zaman)\b/i.test(finalReply)) {
            const directCityReply = targetCity
                ? `${cityLocativeMe} ben sen hangi ilçedesin`
                : `${cityLocativeMe} ben sen nerelisin`;
            console.warn(`[AI_CHAT] Kullanıcı yer söylemeden "ben de ordayım" yanıtı düzeltildi: "${finalReply}" -> "${directCityReply}"`);
            finalReply = directCityReply;
        }

        const isTemplateOrNearRepeat = (candidateText) => {
            const candClean = toTrLower(candidateText || '').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
            if (!candClean) return false;
            if (alreadyProposedCoffee && /kahve\s*i[çc]|bi\s*kahve/i.test(candClean)) return true;
            if (alreadyClaimedSamePlace && /^(?:aa\s+)?ben\s+de\s+\p{L}+(?:da|de|ta|te)y[ıi]m/iu.test(candClean)) return true;
            const candWords = candClean.split(' ').filter(w => w.length >= 2);
            if (candWords.length < 3) return false;
            const candSet = new Set(candWords);
            for (const prev of prevOpTexts.slice(-6)) {
                const prevClean = toTrLower(prev).replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
                const prevWords = prevClean.split(' ').filter(w => w.length >= 2);
                if (prevWords.length < 3) continue;
                let shared = 0;
                for (const w of candSet) {
                    if (prevWords.includes(w)) shared++;
                }
                const ratio = shared / Math.min(candSet.size, prevWords.length);
                if (ratio >= 0.6) return true;
            }
            return false;
        };

        const userAskedHowAreYou = testUserRegex(normalizedUserMsg, HOW_ARE_YOU_REGEX);
        const isRepeatReply = hasDuplicateAiReply(targetUser?.id, finalReply, userBlockedSet, { checkGlobal: false }) || isTemplateOrNearRepeat(finalReply);
        if (isRepeatReply) {
            if (isPureGreeting) {
                const unusedGreetings = VARIED_GREETING_POOL.filter(g => !hasDuplicateAiReply(targetUser?.id, g, userBlockedSet, { checkGlobal: false }));
                if (unusedGreetings.length > 0) {
                    finalReply = unusedGreetings[Math.floor(Math.random() * unusedGreetings.length)];
                }
            } else if (userAskedHowAreYou) {
                const unusedHow = HOW_ARE_YOU_RESPONSES.filter(g => !hasDuplicateAiReply(targetUser?.id, g, userBlockedSet, { checkGlobal: false }));
                if (unusedHow.length > 0) {
                    finalReply = unusedHow[Math.floor(Math.random() * unusedHow.length)];
                }
            } else if (!retriedThisTurn) {
                retriedThisTurn = true;
                const bannedListText = Array.from(new Set([...Array.from(userBlockedSet), ...prevOpTexts.slice(-3), finalReply])).slice(-4).map(r => `"${r}"`).join(', ');
                const retryPrompt = `${systemInstruction}\nÖNEMLİ: ${bannedListText} cümlelerini veya benzer kalıplarını ("aa ben de ...dayım", "kahve içer miyiz") KESİNLİKLE tekrarlama; doğrudan "${normalizedUserMsg}" mesajına bambaşka, kısa (4-8 kelime) ve doğal yeni bir cevap yaz.`;
                const retryRes = await generateTextWithAi({
                    systemInstruction: retryPrompt,
                    contents,
                    temperature: 0.8,
                    maxOutputTokens: 60,
                    timeoutMs: 6000,
                    modelsOverride: preferredModels
                });
                const retryCleaned = cleanAiResponse(retryRes?.rawText || '');
                if (
                    retryCleaned &&
                    retryCleaned.length >= 4 &&
                    !userBlockedSet.has(retryCleaned) &&
                    !isTemplateOrNearRepeat(retryCleaned) &&
                    !(isFemalePersona && FEMALE_ROLE_SWAP_REGEX.test(retryCleaned)) &&
                    !AI_GAVE_OFF_APP_REGEX.test(retryCleaned)
                ) {
                    finalReply = retryCleaned;
                } else if (isTemplateOrNearRepeat(finalReply)) {
                    const placeFollowups = [
                        'orası bana çok yakın akşam müsait misin',
                        'çok yakınmışız ne zaman görüşebiliriz',
                        'süpermiş orda tek mi yaşıyosun',
                        'yakınız o zaman bu hafta müsait olur musun'
                    ].filter(p => !userBlockedSet.has(p) && !isTemplateOrNearRepeat(p));
                    if (placeFollowups.length > 0) {
                        finalReply = placeFollowups[Math.floor(Math.random() * placeFollowups.length)];
                    }
                }
            }
        }

        if (userBlockedSet.has(cleanAiResponse(finalReply) || finalReply)) {
            const safetyPool = (hasPhoneSignal || userHasOffAppIntent)
                ? [...OFF_APP_STALL_RESPONSES, ...PHONE_NUMBER_STALL_RESPONSES]
                : userIsSpicy
                    ? FEMALE_SPICY_FALLBACKS
                    : userAskedHowAreYou
                        ? HOW_ARE_YOU_RESPONSES
                        : isPureGreeting
                            ? VARIED_GREETING_POOL
                            : [
                                'şu an müsait misin biraz sohbet edelim mi',
                                ...TIMELESS_FALLBACKS
                            ];
            const unusedSafe = safetyPool.find(item => !userBlockedSet.has(cleanAiResponse(item) || item));
            if (unusedSafe) {
                finalReply = unusedSafe;
            }
        }
        if (isFemalePersona && FEMALE_ROLE_SWAP_REGEX.test(finalReply)) {
            if (!userIsSpicy) {
                finalReply = pickFallbackResponse(normalizedUserMsg, new Date(), chatHistory);
            } else {
                const unusedSpicy = FEMALE_SPICY_FALLBACKS.find(item => !hasDuplicateAiReply(targetUser?.id, item, userBlockedSet));
                finalReply = unusedSpicy || FEMALE_SPICY_FALLBACKS[Math.floor(Math.random() * FEMALE_SPICY_FALLBACKS.length)];
            }
        }
        if (AI_GAVE_OFF_APP_REGEX.test(finalReply) || AI_INVENTED_NUMBER_REGEX.test(finalReply) || /\bnumaram[ıi]\b/i.test(finalReply) || ((hasPhoneSignal || userHasOffAppIntent) && /bur(?:a?da|dan)\s*(?:devam\s*edelim|kalalım|konuşalım)/i.test(finalReply))) {
            const candidatePool = (willTriggerNumaraHook && !userWroteContactInfo)
                ? NUMARA_PRE_HOOK_RESPONSES
                : [...OFF_APP_STALL_RESPONSES, ...PHONE_NUMBER_STALL_RESPONSES];
            const safeOffApp = candidatePool.find(
                item => !hasDuplicateAiReply(targetUser?.id, item, userBlockedSet, { checkGlobal: false })
            );
            finalReply = safeOffApp || candidatePool[0];
        }
        if (/\bbu\s+saatte\s+nas[ıi]ls[ıi]n\b/i.test(finalReply)) {
            finalReply = finalReply.replace(/\bbu\s+saatte\s+nas[ıi]ls[ıi]n\b/gi, 'uyumadın mı hala nasılsın').replace(/\s+/g, ' ').trim();
        }
        if (timeInfo.turkeyHour >= 6 && timeInfo.turkeyHour < 18) {
            finalReply = finalReply
                .replace(/\b(?:böyle\s+)?gece\s+gece\b/giu, '')
                .replace(/\bbu\s+gece\b/giu, 'bugün')
                .replace(/\biyi\s+geceler\b/giu, 'iyi günler')
                .replace(/\s+/g, ' ')
                .trim();
        }
        if (isFemalePersona && /\bgüzelim\b/iu.test(finalReply)) {
            finalReply = finalReply.replace(/\bgüzelim\b/giu, 'canım').replace(/\s+/g, ' ').trim();
        }
        finalReply = finalReply
            .replace(/([ıiuü])yor?sun(?=\s|$)/giu, '$1yon')
            .replace(/\bne\s+yap[ıi]yon(?=\s|$)/giu, 'napıyon')
            .replace(/([ıiuü])yor(sunuz|lar|muş|mu|du|sa|ken)?(?=\s|$)/giu, '$1yo$2');
        rememberAiReply(finalReply, targetUser?.id);

        console.log(`[AI_CHAT] ${provider || 'AI'} (${model}) yanıt üretti: "${finalReply}"`);
        return finalReply;
    } catch (err) {
        console.error(`[AI_CHAT] AI API Hatası (${err.name || 'Error'}):`, err.message);
        return pickFallbackResponse(userMessage, new Date(), chatHistory);
    }
}

let aiColumnsPromise = null;
async function ensureAiColumns() {
    if (!aiColumnsPromise) {
        aiColumnsPromise = (async () => {
            await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_messages_count INTEGER DEFAULT 0');
            await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_hook_sent BOOLEAN DEFAULT FALSE');
            await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_hook_due_at TIMESTAMPTZ');
            await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_hook_chat_id INTEGER');
            await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_hook_operator_id INTEGER');
            await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS last_locked_promo_at TIMESTAMPTZ');
            await db.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_hook_sent_at TIMESTAMPTZ');
            await db.query('ALTER TABLE chats ADD COLUMN IF NOT EXISTS ai_spicy_mode BOOLEAN DEFAULT FALSE');
        })().catch((err) => {
            aiColumnsPromise = null;
            throw err;
        });
    }
    return aiColumnsPromise;
}

const DEFAULT_NUMARA_HOOK_TEXT = 'Kullanıcı sizinle numarasını paylaşmak için NUMARA PAYLAŞIMI onayında bulunmuştur. Numarayı görüntüleyebilmek için ONAY yazınız. (05** *** ** ** )';
const NUMARA_MEETING_FOLLOWUPS = [
    'numaramı attım ordan yazarsın ararsın beni',
    'numaram geldi mi buluşmayı ordan ayarlarız yazarsın',
    'numaramı gönderdim ordan konuşuruz ararsın',
    'numaram düştü mü sana müsait olunca ordan yazarsın'
];
const NUMARA_GENERAL_FOLLOWUPS = [
    'numaramı attım ordan yazarsın',
    'numaramı gönderdim ordan devam edelim konuşmaya',
    'numaram geldi mi onaylayınca ordan yazarsın',
    'numaram düştü mü sana ordan konuşalım biraz daha'
];
const MEETING_CONTEXT_REGEX = /(buluş|kahve iç|çay iç|yemek y|görüşelim|dışarı çık|yanına gel|evim boş|ne zaman müsait|ne zaman buluş)/i;
const AFFECT_WORDS_REGEX = /(aşkım|bebeğim|hayatım|sevgilim)/i;
const FORBIDDEN_PUSHY_CALL_REGEX = /(çabuk.*ara|hemen ara|dayanamıyorum|aşkım|bebeğim|\bdetay)/i;

function pickNumaraFollowupFallback(historyMessages = []) {
    const historyText = historyMessages.map(m => m?.content || '').join(' ');
    const pool = MEETING_CONTEXT_REGEX.test(historyText) ? NUMARA_MEETING_FOLLOWUPS : NUMARA_GENERAL_FOLLOWUPS;
    return pool[Math.floor(Math.random() * pool.length)];
}

async function generateNumaraFollowup({ chatId, userId }) {
    let historyMessages = [];
    try {
        const histRes = await db.query(
            `SELECT sender_id, content FROM messages
             WHERE chat_id = $1 AND content NOT ILIKE '%NUMARA PAYLAŞIMI%' AND content_type = 'text'
             ORDER BY created_at DESC LIMIT 8`,
            [chatId]
        );
        const userIdStr = String(userId);
        historyMessages = histRes.rows.reverse().map(m => ({
            is_user: String(m.sender_id) === userIdStr,
            content: (m.content || '').trim()
        })).filter(m => m.content);
    } catch (_) {
        historyMessages = [];
    }

    const historyText = historyMessages.map(m => m.content).join(' ');
    const userUsedAffection = historyMessages.some(m => m.is_user && AFFECT_WORDS_REGEX.test(m.content));
    const hasMeetingContext = MEETING_CONTEXT_REGEX.test(historyText);

    const geminiChatKeys = isGeminiChatEnabled() ? getGeminiApiKeys() : [];
    if ((getOpenRouterApiKeys().length === 0 && geminiChatKeys.length === 0) || historyMessages.length === 0) {
        return pickNumaraFollowupFallback(historyMessages);
    }

    const transcript = historyMessages
        .map(m => `${m.is_user ? 'Erkek' : 'Sen'}: ${m.content}`)
        .join('\n');

    const prompt = `Aşağıdaki sohbette az önce karşı tarafa sistemden otomatik "NUMARA PAYLAŞIMI onayında bulunmuştur (ONAY yazınız)" bildirimi gitti.
Şimdi bunun hemen peşine gidecek 1 kısa, doğal takip mesajı yaz.

SOHBET GEÇMİŞİ:
${transcript}

KURALLAR:
1. Sadece kısa ve doğal yaz: "numaramı attım ordan yazarsın" veya "numaramı gönderdim ordan konuşalım" gibi olsun.
2. ASLA "detay / detayları konuşalım" kelimesini kullanma.${hasMeetingContext ? ' Buluşma konusu geçse bile sadece "numaramı attım ordan yazarsın" veya "numaram geldi mi buluşmayı ordan ayarlarız" gibi yaz.' : ''}
3. ${userUsedAffection ? 'Sohbette samimi hitap varsa ölçülü koruyabilirsin.' : 'Sohbette "aşkım", "bebeğim", "hayatım" gibi kelimeler KULLANILMAMIŞ. Sen de ASLA "aşkım", "bebeğim" deme!'}
4. ASLA "çabuk ara", "çabuk çabuk ara", "hemen ara", "dayanamıyorum", "detay" gibi ifadeler kullanma.
5. Tamamen küçük harf kullan, noktalama işareti koyma, en fazla 8-12 kelimelik tek kısa cümle yaz; SADECE cümleyi yaz, kural uygunluğu veya kelime sayısı notu EKLEME!`;

    try {
        const { ok, rawText } = await generateTextWithAi({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            temperature: 0.65,
            maxOutputTokens: 60,
            timeoutMs: 6000
        });
        if (!ok || !rawText) return pickNumaraFollowupFallback(historyMessages);

        const cleaned = cleanAiResponse(rawText);
        if (!cleaned || cleaned.length < 4) return pickNumaraFollowupFallback(historyMessages);
        if (META_LEAK_REGEX.test(cleaned)) return pickNumaraFollowupFallback(historyMessages);
        if (!userUsedAffection && AFFECT_WORDS_REGEX.test(cleaned)) return pickNumaraFollowupFallback(historyMessages);
        if (!hasMeetingContext && /(buluşma|buluşmayı)/i.test(cleaned)) return pickNumaraFollowupFallback(historyMessages);
        if (FORBIDDEN_PUSHY_CALL_REGEX.test(cleaned)) return pickNumaraFollowupFallback(historyMessages);
        return cleaned;
    } catch (_) {
        return pickNumaraFollowupFallback(historyMessages);
    }
}
const HOOK_DELAY_MS = 30000; // AI yanıtından 30 saniye sonra gönder
const activeAiReplyUsers = new Set();

async function sendNumaraHookNow({ io, userId, chatId, operatorId }) {
    try {
        await ensureAiColumns();
        if (!userId) return false;
        if (activeAiReplyUsers.has(String(userId))) {
            // AI cevabı henüz hazırlanıyor/gönderiliyor; erken kesme, 30sn sonraya ertele
            await db.query(
                `UPDATE users SET ai_hook_due_at = NOW() + INTERVAL '30 seconds' WHERE id = $1 AND COALESCE(ai_hook_sent, false) = false`,
                [userId]
            ).catch(() => {});
            return false;
        }

        // Zaten ödeme yapmışsa, kadın kullanıcıysa veya müşteri değilse gönderme
        const userCheck = await db.query(
            `SELECT u.id, u.username, u.role, u.gender, COALESCE(u.ai_hook_sent, false) AS ai_hook_sent,
                    u.ai_hook_chat_id, u.ai_hook_operator_id, u.last_locked_promo_at,
                    EXISTS (
                        SELECT 1 FROM payments p
                        WHERE p.user_id::text = u.id::text
                          AND COALESCE(p.status, 'completed') = 'completed'
                    ) AS has_real_payment
             FROM users u WHERE u.id = $1`,
            [userId]
        );
        if (userCheck.rows.length === 0) return false;
        const uRow = userCheck.rows[0];
        if ((uRow.role !== 'user' && uRow.role !== 'customer') || uRow.has_real_payment || uRow.ai_hook_sent || isFemaleGender(uRow.gender)) {
            return false;
        }

        // Kullanıcı yeni ise son coininde/mesajında fotoğraf promosyonuna takılmadan doğrudan Numara Onay gönderilir
        // (yalnızca aynı kullanıcıya daha önce manuel/otomatik NUMARA PAYLAŞIMI atıldıysa tekrarlanmaz)

        // Daha önce aynı kullanıcıya herhangi bir sohbette manuel/otomatik NUMARA PAYLAŞIMI atıldıysa tekrarlama
        const alreadySentMsg = await db.query(
            `SELECT 1 FROM messages m
             JOIN chats c ON m.chat_id = c.id
             WHERE c.user_id = $1 AND m.content ILIKE '%NUMARA PAYLAŞIMI%'
             LIMIT 1`,
            [userId]
        );
        if (alreadySentMsg.rows.length > 0) {
            await db.query('UPDATE users SET ai_hook_sent = true, ai_hook_due_at = NULL WHERE id = $1', [userId]);
            return false;
        }

        // Hedef sohbet & operatör bilgisi eksikse en son sohbetten bul
        let targetChatId = chatId || uRow.ai_hook_chat_id;
        let targetOperatorId = operatorId || uRow.ai_hook_operator_id;
        if (!targetChatId || !targetOperatorId) {
            const latestChatRes = await db.query(
                `SELECT id, operator_id FROM chats
                 WHERE user_id = $1
                 ORDER BY last_message_at DESC NULLS LAST, id DESC
                 LIMIT 1`,
                [userId]
            );
            if (latestChatRes.rows.length === 0) return false;
            targetChatId = latestChatRes.rows[0].id;
            targetOperatorId = latestChatRes.rows[0].operator_id;
        }

        // Atomik kilit: aynı anda hem setTimeout hem sweeper çalıştırırsa tek sefer göndersin
        const claimRes = await db.query(
            `UPDATE users
             SET ai_hook_sent = true, ai_hook_sent_at = NOW(), ai_hook_due_at = NULL
             WHERE id = $1 AND COALESCE(ai_hook_sent, false) = false
             RETURNING id, username`,
            [userId]
        );
        if (claimRes.rows.length === 0) return false;

        const opRes = await db.query(
            'SELECT id, username, display_name, name, avatar_url FROM users WHERE id = $1',
            [targetOperatorId]
        );
        const operator = opRes.rows[0] || {};
        const opDisplayName = operator.display_name || operator.name || operator.username || 'Fiora';

        const qrRes = await db.query(
            "SELECT content FROM quick_replies WHERE title = 'Numara Onay' OR content ILIKE '%NUMARA PAYLAŞIMI%' ORDER BY id ASC LIMIT 1"
        );
        const hookText = qrRes.rows[0]?.content || DEFAULT_NUMARA_HOOK_TEXT;

        await ensureMessageAttributionColumns();

        const hookMsgRes = await db.query(
            'INSERT INTO messages (chat_id, sender_id, content, content_type, sender_source, is_read, created_at) VALUES ($1, $2, $3, $4, $5, false, NOW()) RETURNING *',
            [targetChatId, targetOperatorId, hookText, 'text', 'numara_hook']
        );
        const savedHookMsg = hookMsgRes.rows[0];

        await db.query(
            'UPDATE chats SET last_message = $1, last_message_at = NOW() WHERE id = $2',
            [hookText, targetChatId]
        );

        const chatIdStr = targetChatId.toString();
        const userIdStr = userId.toString();
        const opIdStr = targetOperatorId.toString();
        const hookMsgToEmit = {
            ...savedHookMsg,
            chat_id: chatIdStr,
            type: savedHookMsg.content_type || 'text',
            sender_id: opIdStr,
            sender_name: opDisplayName,
            sender_username: operator.username,
            sender_avatar: operator.avatar_url,
            created_at: savedHookMsg.created_at || new Date().toISOString()
        };

        if (io) {
            io.to(chatIdStr).emit('receive_message', hookMsgToEmit);
            io.to(userIdStr).emit('new_message', hookMsgToEmit);
            io.to(userIdStr).emit('chat_updated', {
                chatId: chatIdStr,
                last_message: hookText,
                last_message_at: new Date()
            });
        }
        onChatMessagePersisted({ chatId: targetChatId, senderId: targetOperatorId, contentType: 'text', io }).catch(() => {});

        sendPushNotification(userId, {
            title: opDisplayName,
            body: 'Numara Paylaşımı Onayı!',
            data: {
                chatId: chatIdStr,
                senderId: opIdStr,
                senderName: opDisplayName,
                senderAvatar: operator.avatar_url,
                type: 'message'
            }
        }).catch(() => { });

        console.log(`[AI_CHAT] [NUMARA ONAY HOOK] Kullanıcıya (${uRow.username}) kanca mesajı başarıyla atıldı!`);

        // Numara onay mesajından 6-9 saniye sonra doğal "numaram geldi mi çabuk ara beni" takip mesajı
        const followUpDelayMs = Math.floor(Math.random() * 3000) + 6000;
        setTimeout(() => {
            if (io) {
                io.to(chatIdStr).emit('display_typing', { userId: opIdStr, chatId: chatIdStr });
            }
        }, Math.max(2000, followUpDelayMs - 3000));

        setTimeout(async () => {
            try {
                if (io) {
                    io.to(chatIdStr).emit('hide_typing', { userId: opIdStr, chatId: chatIdStr });
                }
                const paidCheck = await db.query(
                    `SELECT 1 FROM payments WHERE user_id::text = $1::text AND COALESCE(status, 'completed') = 'completed' LIMIT 1`,
                    [userIdStr]
                );
                if (paidCheck.rows.length > 0) return;

                const followText = await generateNumaraFollowup({ chatId: targetChatId, userId: userIdStr });
                await ensureMessageAttributionColumns();
                const fMsgRes = await db.query(
                    'INSERT INTO messages (chat_id, sender_id, content, content_type, sender_source, is_read, created_at) VALUES ($1, $2, $3, $4, $5, false, NOW()) RETURNING *',
                    [targetChatId, targetOperatorId, followText, 'text', 'numara_hook']
                );
                const savedFollowMsg = fMsgRes.rows[0];
                await db.query('UPDATE chats SET last_message = $1, last_message_at = NOW() WHERE id = $2', [followText, targetChatId]);

                const followToEmit = {
                    ...savedFollowMsg,
                    chat_id: chatIdStr,
                    type: savedFollowMsg.content_type || 'text',
                    sender_id: opIdStr,
                    sender_name: opDisplayName,
                    sender_username: operator.username,
                    sender_avatar: operator.avatar_url,
                    created_at: savedFollowMsg.created_at || new Date().toISOString()
                };

                if (io) {
                    io.to(chatIdStr).emit('receive_message', followToEmit);
                    io.to(userIdStr).emit('new_message', followToEmit);
                    io.to(userIdStr).emit('chat_updated', {
                        chatId: chatIdStr,
                        last_message: followText,
                        last_message_at: new Date()
                    });
                }
                onChatMessagePersisted({ chatId: targetChatId, senderId: targetOperatorId, contentType: 'text', io }).catch(() => {});

                sendPushNotification(userId, {
                    title: opDisplayName,
                    body: followText,
                    data: {
                        chatId: chatIdStr,
                        senderId: opIdStr,
                        senderName: opDisplayName,
                        senderAvatar: operator.avatar_url,
                        type: 'message'
                    }
                }).catch(() => { });

                console.log(`[AI_CHAT] [NUMARA TAKİP] (${uRow.username}): "${followText}"`);
            } catch (fErr) {
                console.warn('[AI_CHAT] Numara takip mesajı hatası:', fErr.message);
            }
        }, followUpDelayMs).unref?.();

        return true;
    } catch (hookErr) {
        console.error('[AI_CHAT] Hook mesajı gönderme hatası:', hookErr.message);
        return false;
    }
}

async function scheduleAiNumaraHook({ io, userId, chatId = null, operatorId = null, delayMs = HOOK_DELAY_MS, forceResetDue = false }) {
    try {
        await ensureAiColumns();
        if (!userId) return;

        // Veritabanına due zamanını yaz (AI yanıtı bittiyse 30sn sonrası olarak güncellenir)
        const dueExpr = forceResetDue
            ? "NOW() + ($4 || ' milliseconds')::interval"
            : "COALESCE(ai_hook_due_at, NOW() + ($4 || ' milliseconds')::interval)";

        const upd = await db.query(
            `UPDATE users
             SET ai_hook_due_at = ${dueExpr},
                 ai_hook_chat_id = COALESCE($2, ai_hook_chat_id),
                 ai_hook_operator_id = COALESCE($3, ai_hook_operator_id)
             WHERE id = $1
               AND role IN ('user', 'customer')
               AND ${NON_FEMALE_USER_SQL('')}
               AND COALESCE(ai_hook_sent, false) = false
               AND NOT EXISTS (
                   SELECT 1 FROM payments p
                   WHERE p.user_id::text = users.id::text
                     AND COALESCE(p.status, 'completed') = 'completed'
               )
             RETURNING id`,
            [userId, chatId || null, operatorId || null, String(delayMs)]
        );

        if (upd.rows.length > 0) {
            setTimeout(() => {
                sendNumaraHookNow({ io, userId, chatId, operatorId }).catch(() => { });
            }, delayMs);
        }
    } catch (err) {
        console.error('[AI_CHAT] scheduleAiNumaraHook error:', err.message);
    }
}

let aiHookSweeperStarted = false;
const recoveredPendingMsgIds = new Set();

async function recoverPendingAiReplies(io, { minAgeSeconds = 0 } = {}) {
    if (process.env.AI_AUTO_REPLY_ENABLED === 'false') return;
    if (Date.now() < aiAutoPausedUntil) return;

    try {
        await ensureAiColumns();
        const pendingRes = await db.query(
            `SELECT * FROM (
                SELECT DISTINCT ON (c.id)
                    c.id AS chat_id,
                    c.user_id,
                    c.operator_id,
                    m.id AS last_msg_id,
                    m.sender_id,
                    m.content,
                    m.content_type,
                    m.created_at
                FROM chats c
                JOIN users u ON u.id = c.user_id
                JOIN messages m ON m.chat_id = c.id
                WHERE u.role IN ('user', 'customer')
                  AND ${NON_FEMALE_USER_SQL('u')}
                  AND COALESCE(u.ai_messages_count, 0) < 5
                  AND NOT EXISTS (
                      SELECT 1 FROM payments p
                      WHERE p.user_id::text = u.id::text
                        AND COALESCE(p.status, 'completed') = 'completed'
                  )
                  AND m.created_at > NOW() - INTERVAL '10 minutes'
                ORDER BY c.id, m.created_at DESC, m.id DESC
            ) latest
            WHERE latest.sender_id::text = latest.user_id::text
              AND latest.content_type = 'text'
              AND COALESCE(TRIM(latest.content), '') <> ''
              AND latest.created_at <= NOW() - ($1 * INTERVAL '1 second')
            ORDER BY latest.created_at ASC
            LIMIT 15`,
            [Math.max(0, Number(minAgeSeconds) || 0)]
        );

        for (const row of pendingRes.rows) {
            const chatIdStr = String(row.chat_id);
            const msgIdStr = String(row.last_msg_id);
            if (recoveredPendingMsgIds.has(msgIdStr)) continue;
            if (activeAiReplyChats.has(chatIdStr) || pendingAiDebounces.has(chatIdStr)) continue;

            recoveredPendingMsgIds.add(msgIdStr);
            if (recoveredPendingMsgIds.size > 500) {
                const oldest = recoveredPendingMsgIds.values().next().value;
                recoveredPendingMsgIds.delete(oldest);
            }

            console.log(`[AI_CHAT] Cevapsız kalmış mesaj kurtarılıyor (chatId=${chatIdStr}, msgId=${msgIdStr})`);
            processAiAutoReply({
                io,
                chatId: row.chat_id,
                userId: row.user_id,
                operatorId: row.operator_id,
                userMessage: row.content
            }).catch((err) => {
                console.error('[AI_CHAT] Recovery processAiAutoReply hatası:', err.message);
            });
        }
    } catch (err) {
        console.error('[AI_CHAT] Pending AI recovery error:', err.message);
    }
}

function startAiHookSweeper(io) {
    if (aiHookSweeperStarted) return;
    aiHookSweeperStarted = true;

    const runSweep = async () => {
        try {
            await ensureAiColumns();
            const dueRes = await db.query(
                `SELECT u.id, u.ai_hook_chat_id, u.ai_hook_operator_id
                 FROM users u
                 WHERE u.role IN ('user', 'customer')
                   AND ${NON_FEMALE_USER_SQL('u')}
                   AND COALESCE(u.ai_hook_sent, false) = false
                   AND NOT EXISTS (
                       SELECT 1 FROM payments p
                       WHERE p.user_id::text = u.id::text
                         AND COALESCE(p.status, 'completed') = 'completed'
                   )
                   AND (
                       (u.ai_hook_due_at IS NOT NULL AND u.ai_hook_due_at <= NOW())
                       OR (
                           u.ai_hook_due_at IS NULL
                           AND (COALESCE(u.ai_messages_count, 0) >= 5 OR u.balance <= 0)
                           AND u.created_at > NOW() - INTERVAL '24 hours'
                           AND EXISTS (SELECT 1 FROM chats c WHERE c.user_id = u.id)
                           AND NOT EXISTS (
                               SELECT 1 FROM chats c
                               WHERE c.user_id = u.id
                                 AND c.last_message_at > NOW() - INTERVAL '30 seconds'
                           )
                       )
                   )
                 LIMIT 20`
            );

            for (const row of dueRes.rows) {
                if (activeAiReplyUsers.has(String(row.id))) continue;
                await sendNumaraHookNow({
                    io,
                    userId: row.id,
                    chatId: row.ai_hook_chat_id,
                    operatorId: row.ai_hook_operator_id
                });
            }
        } catch (err) {
            console.error('[AI_CHAT] Sweeper error:', err.message);
        }
    };

    const timer = setInterval(runSweep, 10000);
    if (typeof timer.unref === 'function') timer.unref();
    setTimeout(runSweep, 5000).unref?.();

    // Deploy/restart sırasında RAM zamanlayıcısı kesilen son 10 dk'lık mesajları kurtar
    setTimeout(() => {
        recoverPendingAiReplies(io, { minAgeSeconds: 0 }).catch(() => { });
    }, 6000).unref?.();
    const recoveryTimer = setInterval(() => {
        recoverPendingAiReplies(io, { minAgeSeconds: 45 }).catch(() => { });
    }, 30000);
    if (typeof recoveryTimer.unref === 'function') recoveryTimer.unref();
}

const HOW_ARE_YOU_REGEX = /(?:^|\s)(?:nas[ıi]ls[ıi]n\w*|nasilsin\w*|naber|ne\s*haber|keyfin\s*nas[ıi]l|iyi\s*misin\w*)(?:\s|$|[?!.,])/i;
const HOW_ARE_YOU_RESPONSES = [
    'iyiyim tatlım sen nasılsın neler yapıyosun',
    'çok iyiyim ya seni görünce daha iyi oldum sen nasılsın',
    'iyiyim yakışıklı senin keyfin nasıl bakalım',
    'süperim ya senden ne haber neler yapıyosun',
    'iyiyim canım biraz sıkılıyordum sen geldin iyi oldu sen nasılsın'
];

const VARIED_GREETING_POOL = [
    'selam naber',
    'selam naber nasıl gidiyo',
    'merhaba nasıl gidiyo',
    'selam napıyosun',
    'slm keyfin nasıl'
];

const OPENING_STYLE_HINTS = [
    'Gerçek bir kadın gibi kısa, sade ve sıcak bir ilk selam ver ("selam naber", "merhaba nasılsın" gibi; asla "bu saatte nasılsın", "kimsin", "nerelisin" veya "sohbet etmek hoşuma gitti" yazma).',
    'Samimi, rahat WhatsApp ağzıyla 3-7 kelimelik doğal bir ilk mesaj yaz; sanki gerçek hayatta yeni tanıştığın birine yazıyormuşsun gibi akıcı olsun.',
    'Sıcak ve meraklı ama abartısız bir karşılama yaz; asla yapay veya bozuk soru kalıpları ("bu saatte nasılsın" gibi) kurma.',
    'Düz, günlük ve doğal Türkçe konuş; sadece samimi bir selam ve tek kısa soruyla başla.'
];

const RECENT_AI_REPLIES = [];
const recentRepliesByUser = new Map();

function getUserRecentAiReplies(userId) {
    if (!userId) return [];
    return recentRepliesByUser.get(String(userId)) || [];
}

function normalizeSimilarityText(text) {
    return String(text || '')
        .toLowerCase()
        .replace(/\p{Extended_Pictographic}/gu, '')
        .replace(/[^\p{L}\p{N}\s]/gu, ' ')
        .replace(/(.)\1+/gu, '$1')
        .replace(/\bnerden\b/g, 'nereden')
        .replace(/\bmrb\b/g, 'merhaba')
        .replace(/\bslm\b/g, 'selam')
        .replace(/\bnbr\b/g, 'naber')
        .replace(/\bnapiyo\w*/g, 'ne yapıyosun')
        .replace(/\bnapıyo\w*/g, 'ne yapıyosun')
        .replace(/\b(\p{L}+?)yo\b/gu, '$1yor')
        .replace(/\s+/g, ' ')
        .trim();
}

function isNearDuplicateReply(candidateText, existingText) {
    const a = normalizeSimilarityText(candidateText);
    const b = normalizeSimilarityText(existingText);
    if (!a || !b) return false;
    if (a === b) return true;

    const wordsA = a.split(' ').filter(w => w.length >= 2);
    const wordsB = b.split(' ').filter(w => w.length >= 2);
    if (wordsA.length <= 5 && wordsB.length <= 5 && wordsA[0] && wordsA[0] === wordsB[0]) {
        if (/^(merhaba|selam|hey|naber|hoşgeldin|günaydın)$/i.test(wordsA[0])) {
            return true;
        }
    }
    if (wordsA.length >= 3 && wordsB.length >= 3) {
        if (a.includes(b) || b.includes(a)) {
            return true;
        }
        const setA = new Set(wordsA);
        const setB = new Set(wordsB);
        let shared = 0;
        for (const w of setA) {
            if (setB.has(w)) shared++;
        }
        const unionSize = new Set([...setA, ...setB]).size;
        const minSize = Math.min(setA.size, setB.size);
        if ((unionSize >= 4 && (shared / unionSize) >= 0.72) || (minSize >= 4 && (shared / minSize) >= 0.85)) {
            return true;
        }
    }

    if (a.length >= 12 && b.length >= 12) {
        const gramsA = new Set();
        const gramsB = new Set();
        for (let i = 0; i <= a.length - 3; i++) gramsA.add(a.slice(i, i + 3));
        for (let i = 0; i <= b.length - 3; i++) gramsB.add(b.slice(i, i + 3));
        let overlap = 0;
        for (const g of gramsA) {
            if (gramsB.has(g)) overlap++;
        }
        const dice = (2 * overlap) / (gramsA.size + gramsB.size);
        if (dice >= 0.85) return true;
    }

    return false;
}

function hasDuplicateAiReply(userId, reply, extraBlockedSet = null, { checkGlobal = true } = {}) {
    if (!reply) return false;
    const cleaned = cleanAiResponse(reply) || reply;
    if (checkGlobal && RECENT_AI_REPLIES.includes(cleaned)) return true;
    if (extraBlockedSet) {
        for (const blocked of extraBlockedSet) {
            if (isNearDuplicateReply(cleaned, blocked)) return true;
        }
    }
    const userList = getUserRecentAiReplies(userId);
    return userList.some(existing => isNearDuplicateReply(cleaned, existing));
}

function rememberAiReply(text, userId = null) {
    const cleaned = cleanAiResponse(text) || text;
    if (!cleaned) return;
    RECENT_AI_REPLIES.push(cleaned);
    if (RECENT_AI_REPLIES.length > 35) RECENT_AI_REPLIES.shift();

    if (userId) {
        const key = String(userId);
        const list = recentRepliesByUser.get(key) || [];
        list.push(cleaned);
        if (list.length > 20) list.shift();
        recentRepliesByUser.set(key, list);
        if (recentRepliesByUser.size > 500) {
            const oldestKey = recentRepliesByUser.keys().next().value;
            recentRepliesByUser.delete(oldestKey);
        }
    }
}

const AI_BURST_DEBOUNCE_MS = 4000;
const pendingAiDebounces = new Map();
const activeAiReplyChats = new Set();
const queuedAiReplyArgs = new Map();

function releaseAiChatLockAndRunNext(chatIdStr, userIdStr) {
    activeAiReplyChats.delete(chatIdStr);
    const nextArgs = queuedAiReplyArgs.get(chatIdStr);
    if (nextArgs) {
        queuedAiReplyArgs.delete(chatIdStr);
        executeAiAutoReply(nextArgs).catch((err) => {
            console.error('[AI_CHAT] Kuyruktaki AI yanıt hatası:', err.message);
        });
        return;
    }
    if (!pendingAiDebounces.has(chatIdStr)) {
        activeAiReplyUsers.delete(userIdStr);
    }
}

/**
 * Arka arkaya kısa sürede atılan mesajları birleştirip sırayla AI yanıtı üretir.
 */
async function processAiAutoReply(args) {
    if (process.env.AI_AUTO_REPLY_ENABLED === 'false') {
        return;
    }
    if (Date.now() < aiAutoPausedUntil) {
        return;
    }
    const { chatId, userId } = args || {};
    if (!chatId || !userId) return;

    const chatIdStr = chatId.toString();
    const userIdStr = userId.toString();
    activeAiReplyUsers.add(userIdStr);

    const existing = pendingAiDebounces.get(chatIdStr);
    if (existing) {
        clearTimeout(existing.timer);
    }

    const timer = setTimeout(() => {
        pendingAiDebounces.delete(chatIdStr);
        if (activeAiReplyChats.has(chatIdStr)) {
            queuedAiReplyArgs.set(chatIdStr, args);
            return;
        }
        executeAiAutoReply(args).catch((err) => {
            console.error('[AI_CHAT] executeAiAutoReply hatası:', err.message);
            releaseAiChatLockAndRunNext(chatIdStr, userIdStr);
        });
    }, AI_BURST_DEBOUNCE_MS);
    timer.unref?.();

    pendingAiDebounces.set(chatIdStr, { timer, args });
}

async function selectFreePoolPhotoForUser(userId, chatId) {
    try {
        const { ensureLockedPhotoPromoSchema } = require('./lockedPhotoPromoService');
        await ensureLockedPhotoPromoSchema();

        const unseenByUser = await db.query(
            `SELECT p.id, p.image_url, p.title
             FROM locked_photo_pool p
             WHERE p.is_active = TRUE
               AND NOT EXISTS (
                   SELECT 1 FROM locked_photo_deliveries d
                   WHERE d.photo_id = p.id AND d.user_id = $1
               )
               AND NOT EXISTS (
                   SELECT 1 FROM messages m
                   JOIN chats c ON m.chat_id = c.id
                   WHERE c.user_id = $1
                     AND m.content = p.image_url
                     AND m.content_type IN ('image', 'locked_image')
               )
             ORDER BY RANDOM()
             LIMIT 1`,
            [userId]
        );
        if (unseenByUser.rows.length > 0) {
            return unseenByUser.rows[0];
        }

        const unseenInChat = await db.query(
            `SELECT p.id, p.image_url, p.title
             FROM locked_photo_pool p
             WHERE p.is_active = TRUE
               AND NOT EXISTS (
                   SELECT 1 FROM messages m
                   WHERE m.chat_id = $1
                     AND m.content = p.image_url
                     AND m.content_type IN ('image', 'locked_image')
               )
             ORDER BY RANDOM()
             LIMIT 1`,
            [chatId]
        );
        return unseenInChat.rows[0] || null;
    } catch (err) {
        console.warn('[AI_CHAT] Havuzdan ücretsiz fotoğraf seçme hatası:', err.message);
        return null;
    }
}

/**
 * Yeni kullanıcının operatöre attığı mesaja otomatik AI yanıtı üretir ve süreci yönetir.
 */
async function executeAiAutoReply({ io, chatId, userId, operatorId, userMessage }) {
    const userIdStr = userId.toString();
    const opIdStr = operatorId.toString();
    const chatIdStr = chatId.toString();
    activeAiReplyChats.add(chatIdStr);
    activeAiReplyUsers.add(userIdStr);

    try {
        await ensureAiColumns();

        // 1. Kullanıcı uygunluk kontrolü (Sadece yeni üyeler, ai_messages_count < 5, hiç gerçek ödeme yapmamış)
        const userRes = await db.query(
            `SELECT u.id, u.username, u.display_name, u.age, u.city, u.job, u.interests, u.role, u.gender, u.balance,
                    COALESCE(u.ai_messages_count, 0) as ai_messages_count,
                    COALESCE(u.ai_hook_sent, false) as ai_hook_sent,
                    COALESCE(ch.ai_spicy_mode, false) as ai_spicy_mode,
                    EXISTS (
                        SELECT 1 FROM payments p
                        WHERE p.user_id::text = u.id::text
                          AND COALESCE(p.status, 'completed') = 'completed'
                    ) as has_real_payment
             FROM users u
             LEFT JOIN chats ch ON ch.id = $2
             WHERE u.id = $1`,
            [userId, chatId]
        );
        if (userRes.rows.length === 0) {
            releaseAiChatLockAndRunNext(chatIdStr, userIdStr);
            return;
        }
        const user = userRes.rows[0];

        // Sadece normal erkek/kadın-olmayan müşteri rolü için geçerli
        if ((user.role !== 'user' && user.role !== 'customer') || isFemaleGender(user.gender)) {
            releaseAiChatLockAndRunNext(chatIdStr, userIdStr);
            return;
        }

        // Gerçek ödeme yapmışsa (ödeyen üye) yapay zeka devreden çıkar
        if (user.has_real_payment) {
            console.log(`[AI_CHAT] Atlandı (${user.username}): gerçek ödeme kaydı mevcut.`);
            releaseAiChatLockAndRunNext(chatIdStr, userIdStr);
            return;
        }

        // 5 mesaj kotası dolduysa AI artık cevap vermez
        if (user.ai_messages_count >= 5) {
            console.log(`[AI_CHAT] Atlandı (${user.username}): 5 mesaj kotası doldu (${user.ai_messages_count}/5).`);
            releaseAiChatLockAndRunNext(chatIdStr, userIdStr);
            return;
        }

        // 2. Operatör bilgilerini çek
        const opRes = await db.query(
            'SELECT id, username, display_name, name, age, city, gender, bio, interests, avatar_url FROM users WHERE id = $1',
            [operatorId]
        );
        if (opRes.rows.length === 0) {
            releaseAiChatLockAndRunNext(chatIdStr, userIdStr);
            return;
        }
        const operator = opRes.rows[0];
        const opDisplayName = operator.display_name || operator.name || operator.username || 'Fiora';

        // 3. İnsansı bekleme ve "Yazıyor..." animasyonu (önce bekle, böylece arada atılan arka arkaya mesajlar tek cevaba birleşir)
        const typingDelayMs = Math.floor(Math.random() * 5000) + 5000; // 5.000 - 10.000 ms (5-10 sn)
        const totalReplyDelayMs = Math.floor(Math.random() * 8000) + 16000; // 16.000 - 24.000 ms

        const typingTimer = setTimeout(() => {
            if (Date.now() < aiAutoPausedUntil) return;
            if (io) {
                io.to(chatIdStr).emit('display_typing', {
                    userId: opIdStr,
                    chatId: chatIdStr
                });
            }
        }, typingDelayMs);

        await new Promise((resolve) => setTimeout(resolve, totalReplyDelayMs));
        clearTimeout(typingTimer);

        // Bekleme süresinde gelen ek kullanıcı mesajları bu yanıtta birleştirileceği için kuyruğu temizle
        const pendingBounce = pendingAiDebounces.get(chatIdStr);
        if (pendingBounce) {
            clearTimeout(pendingBounce.timer);
            pendingAiDebounces.delete(chatIdStr);
        }
        queuedAiReplyArgs.delete(chatIdStr);

        if (Date.now() < aiAutoPausedUntil) {
            if (io) {
                io.to(chatIdStr).emit('hide_typing', { userId: opIdStr, chatId: chatIdStr });
            }
            releaseAiChatLockAndRunNext(chatIdStr, userIdStr);
            return;
        }

        // 4. Güncel mesaj geçmişini al (bekleme sırasında atılan tüm balonlar dahil)
        const historyRes = await db.query(
            `SELECT sender_id, content, content_type FROM messages
             WHERE chat_id = $1
               AND content_type IN ('text', 'image', 'locked_image', 'locked_video', 'video', 'audio')
               AND COALESCE(content, '') NOT ILIKE '%NUMARA PAYLAŞIMI%'
             ORDER BY created_at DESC LIMIT 10`,
            [chatId]
        );
        const chatHistory = historyRes.rows.reverse().map(m => {
            const isUser = m.sender_id.toString() === userIdStr;
            const cType = m.content_type || 'text';
            let textContent = m.content || '';
            if (cType === 'locked_image') {
                textContent = isUser ? '[Kullanıcı kilitli fotoğraf gönderdi]' : '[Sen az önce kullanıcıya 100 coinlik kilitli bir özel fotoğraf gönderdin]';
            } else if (cType === 'image') {
                textContent = isUser ? '[Kullanıcı fotoğraf gönderdi]' : '[Sen az önce kullanıcıya fotoğraf gönderdin]';
            } else if (cType === 'locked_video' || cType === 'video') {
                textContent = isUser ? '[Kullanıcı video gönderdi]' : '[Sen az önce kullanıcıya video gönderdin]';
            } else if (cType === 'audio') {
                textContent = isUser ? '[Kullanıcı ses kaydı gönderdi]' : '[Sen ses kaydı gönderdin]';
            }
            return {
                is_user: isUser,
                content_type: cType,
                content: textContent
            };
        });

        // Bekleme sırasında insan operatör araya girip cevap verdiyse AI tekrar cevap atmasın
        if (chatHistory.length > 0 && !chatHistory[chatHistory.length - 1].is_user) {
            if (io) {
                io.to(chatIdStr).emit('hide_typing', { userId: opIdStr, chatId: chatIdStr });
            }
            releaseAiChatLockAndRunNext(chatIdStr, userIdStr);
            return;
        }

        // Arka arkaya atılan son kullanıcı balonlarını tek mesajda birleştir
        const trailingUserMsgs = [];
        for (let i = chatHistory.length - 1; i >= 0; i--) {
            if (chatHistory[i].is_user) trailingUserMsgs.unshift(chatHistory[i].content.trim());
            else break;
        }
        const effectiveUserMessage = trailingUserMsgs.length > 0
            ? trailingUserMsgs.join(' ')
            : userMessage;

        console.log(`[AI_CHAT] Yeni kullanıcı (${user.username}, Mesaj #${user.ai_messages_count + 1}) için AI yanıtı hazırlanıyor...`);

        let bannedReplies = [];
        try {
            const crossChatRes = await db.query(
                `SELECT m.content
                 FROM messages m
                 JOIN chats c ON m.chat_id = c.id
                 WHERE c.user_id = $1
                   AND m.sender_id::text <> $1::text
                   AND m.content_type = 'text'
                   AND m.content IS NOT NULL
                 ORDER BY m.created_at DESC
                 LIMIT 10`,
                [userId]
            );
            bannedReplies = crossChatRes.rows.map(r => r.content).filter(Boolean);
        } catch (crossErr) {
            console.warn('[AI_CHAT] Cross-chat duplicate list fetch error:', crossErr.message);
        }

        let selectedFreePhoto = null;
        if (testUserRegex(effectiveUserMessage, PHOTO_REQUEST_REGEX)) {
            const sentImgCountRes = await db.query(
                `SELECT COUNT(*)::int AS cnt
                 FROM messages
                 WHERE chat_id = $1
                   AND sender_id::text = $2::text
                   AND content_type IN ('image', 'locked_image')`,
                [chatId, operatorId]
            ).catch(() => ({ rows: [{ cnt: 0 }] }));
            const alreadySentInChat = Number(sentImgCountRes.rows[0]?.cnt || 0);
            if (alreadySentInChat < 1) {
                selectedFreePhoto = await selectFreePoolPhotoForUser(userId, chatId);
            }
        }

        // 5. AI yanıtını üret
        let aiReplyText;
        try {
            aiReplyText = await generateAiReply({
                operator: operator,
                targetUser: user,
                userMessage: effectiveUserMessage,
                chatHistory: chatHistory,
                bannedReplies: bannedReplies,
                pendingFreePhoto: Boolean(selectedFreePhoto),
                chatId: chatIdStr,
                initialSpicyMode: Boolean(user.ai_spicy_mode)
            });
        } catch (genErr) {
            if (io) {
                io.to(chatIdStr).emit('hide_typing', { userId: opIdStr, chatId: chatIdStr });
            }
            releaseAiChatLockAndRunNext(chatIdStr, userIdStr);
            throw genErr;
        }

        if (Date.now() < aiAutoPausedUntil) {
            if (io) {
                io.to(chatIdStr).emit('hide_typing', { userId: opIdStr, chatId: chatIdStr });
            }
            releaseAiChatLockAndRunNext(chatIdStr, userIdStr);
            return;
        }

        // 6. Cevabı kaydet ve gönder
        if (io) {
            io.to(chatIdStr).emit('hide_typing', {
                userId: opIdStr,
                chatId: chatIdStr
            });
        }

        await ensureMessageAttributionColumns();

        const msgRes = await db.query(
            'INSERT INTO messages (chat_id, sender_id, content, content_type, sender_source, is_read, created_at) VALUES ($1, $2, $3, $4, $5, false, NOW()) RETURNING *',
            [chatId, operatorId, aiReplyText, 'text', 'ai']
        );
        const savedMsg = msgRes.rows[0];

        await db.query(
            'UPDATE chats SET last_message = $1, last_message_at = NOW() WHERE id = $2',
            [aiReplyText, chatId]
        );

        const msgToEmit = {
            ...savedMsg,
            chat_id: chatIdStr,
            type: savedMsg.content_type || 'text',
            sender_id: opIdStr,
            sender_name: opDisplayName,
            sender_username: operator.username,
            sender_avatar: operator.avatar_url,
            created_at: savedMsg.created_at || new Date().toISOString()
        };

        if (io) {
            io.to(chatIdStr).emit('receive_message', msgToEmit);
            io.to(userIdStr).emit('new_message', msgToEmit);
            io.to(userIdStr).emit('chat_updated', {
                chatId: chatIdStr,
                last_message: aiReplyText,
                last_message_at: new Date()
            });
        }
        onChatMessagePersisted({ chatId, senderId: operatorId, contentType: 'text', io }).catch(() => {});

        sendPushNotification(userId, {
            title: opDisplayName,
            body: aiReplyText,
            data: {
                chatId: chatIdStr,
                senderId: opIdStr,
                senderName: opDisplayName,
                senderAvatar: operator.avatar_url,
                type: 'message'
            }
        }).catch(() => { });

        if (selectedFreePhoto?.image_url) {
            try {
                if (io) {
                    io.to(chatIdStr).emit('display_typing', { userId: opIdStr, chatId: chatIdStr });
                }
                await new Promise((resolve) => setTimeout(resolve, 1800));
                if (io) {
                    io.to(chatIdStr).emit('hide_typing', { userId: opIdStr, chatId: chatIdStr });
                }

                const lockedCost = 100;
                const imgRes = await db.query(
                    `INSERT INTO messages (chat_id, sender_id, content, content_type, sender_source, unlock_cost, is_unlocked, is_read, created_at)
                     VALUES ($1, $2, $3, 'locked_image', 'ai', $4, false, false, NOW())
                     RETURNING *`,
                    [chatId, operatorId, selectedFreePhoto.image_url, lockedCost]
                );
                const savedImg = imgRes.rows[0];

                await db.query(
                    "UPDATE chats SET last_message = '🔒 Kilitli Resim', last_message_at = NOW() WHERE id = $1",
                    [chatId]
                );
                await db.query(
                    'UPDATE locked_photo_pool SET sent_count = sent_count + 1, updated_at = NOW() WHERE id = $1',
                    [selectedFreePhoto.id]
                ).catch(() => {});
                await db.query(
                    `INSERT INTO locked_photo_deliveries
                        (photo_id, user_id, operator_id, chat_id, pre_message_id, message_id, trigger_type, pre_message_text, unlock_cost)
                     VALUES ($1, $2, $3, $4, $5, $6, 'ai_photo_request', $7, $8)`,
                    [selectedFreePhoto.id, userId, operatorId, chatId, savedMsg.id, savedImg.id, aiReplyText, lockedCost]
                ).catch(() => {});

                const imgToEmit = await resolveMessageForClient({
                    ...savedImg,
                    chat_id: chatIdStr,
                    type: 'locked_image',
                    unlock_cost: lockedCost,
                    is_unlocked: false,
                    sender_id: opIdStr,
                    sender_name: opDisplayName,
                    sender_username: operator.username,
                    sender_avatar: operator.avatar_url,
                    created_at: savedImg.created_at || new Date().toISOString()
                });

                if (io) {
                    io.to(chatIdStr).emit('receive_message', imgToEmit);
                    io.to(userIdStr).emit('new_message', imgToEmit);
                    io.to(userIdStr).emit('chat_updated', {
                        chatId: chatIdStr,
                        last_message: '🔒 Kilitli Resim',
                        last_message_at: new Date()
                    });
                    io.emit('admin_notification', imgToEmit);
                }
                onChatMessagePersisted({ chatId, senderId: operatorId, contentType: 'locked_image', io }).catch(() => {});

                sendPushNotification(userId, {
                    title: opDisplayName,
                    body: '🔒 Sana özel kilitli bir fotoğraf gönderdi',
                    data: {
                        chatId: chatIdStr,
                        senderId: opIdStr,
                        senderName: opDisplayName,
                        senderAvatar: operator.avatar_url,
                        type: 'message'
                    }
                }).catch(() => { });

                console.log(`[AI_CHAT] Havuzdan 100 coin kilitli foto (#${selectedFreePhoto.id}) gönderildi: [${opDisplayName} -> ${user.username}]`);
            } catch (photoErr) {
                console.error('[AI_CHAT] Ücretsiz havuz fotoğrafı gönderme hatası:', photoErr.message);
            }
        }

        const updatedUserRes = await db.query(
            'UPDATE users SET ai_messages_count = COALESCE(ai_messages_count, 0) + 1 WHERE id = $1 RETURNING ai_messages_count, balance, ai_hook_sent',
            [userId]
        );
        const updatedUser = updatedUserRes.rows[0];
        const currentCount = updatedUser?.ai_messages_count || 0;
        const currentBalance = parseFloat(updatedUser?.balance || 0);

        console.log(`[AI_CHAT] Yanıt gönderildi: [${operator.display_name} -> ${user.username}]: "${aiReplyText}" (Kullanılan AI Mesajı: ${currentCount}/5, Kalan Bakiye: ${currentBalance})`);

        releaseAiChatLockAndRunNext(chatIdStr, userIdStr);

        // 7. 5. MESAJ / COİN BİTTİĞİNDE OTOMATİK ONAY MESAJI (AI yanıtından tam 30 saniye sonra)
        if ((currentCount >= 5 || currentBalance <= 0) && !updatedUser.ai_hook_sent) {
            console.log(`[AI_CHAT] Kullanıcının (${user.username}) 5 hakkı/coini bitti! 30 saniye sonra Numara Onay mesajı atılacak...`);
            await scheduleAiNumaraHook({
                io,
                userId,
                chatId,
                operatorId,
                delayMs: HOOK_DELAY_MS,
                forceResetDue: true
            });
        }

    } catch (err) {
        releaseAiChatLockAndRunNext(chatIdStr, userIdStr);
        console.error('[AI_CHAT] executeAiAutoReply hatası:', err.message);
    }
}

function getAiStatus() {
    const enabled = process.env.AI_AUTO_REPLY_ENABLED !== 'false';
    const openRouterKeyCount = getOpenRouterApiKeys().length;
    const geminiKeyCount = isGeminiChatEnabled() ? getGeminiApiKeys().length : 0;
    const keyCount = openRouterKeyCount + geminiKeyCount;
    const now = Date.now();
    const paused = aiAutoPausedUntil > now;
    const pausedRemainingSec = paused ? Math.ceil((aiAutoPausedUntil - now) / 1000) : 0;

    let reason = 'active';
    if (!enabled) reason = 'disabled';
    else if (keyCount === 0) reason = 'no_keys';
    else if (paused) reason = 'quota_paused';

    return {
        active: enabled && keyCount > 0 && !paused,
        reason,
        pausedRemainingSec,
        pausedUntil: paused ? new Date(aiAutoPausedUntil).toISOString() : null,
        keyCount,
        providers: {
            openrouter: openRouterKeyCount,
            gemini: geminiKeyCount
        }
    };
}

async function willAiHandleUserMessage({ userId, type = 'text' } = {}) {
    if (process.env.AI_AUTO_REPLY_ENABLED === 'false') return false;
    if (Date.now() < aiAutoPausedUntil) return false;
    if (type !== 'text' || !userId) return false;
    try {
        const res = await db.query(
            `SELECT u.role, u.gender, COALESCE(u.ai_messages_count, 0) AS ai_messages_count,
                    EXISTS (
                        SELECT 1 FROM payments p
                        WHERE p.user_id::text = u.id::text
                          AND COALESCE(p.status, 'completed') = 'completed'
                    ) AS has_real_payment
             FROM users u
             WHERE u.id = $1
             LIMIT 1`,
            [userId]
        );
        if (res.rows.length === 0) return false;
        const u = res.rows[0];
        if ((u.role !== 'user' && u.role !== 'customer') || isFemaleGender(u.gender)) return false;
        if (u.has_real_payment) return false;
        if (Number(u.ai_messages_count || 0) >= 5) return false;
        return true;
    } catch (_) {
        return false;
    }
}

module.exports = {
    generateAiReply,
    processAiAutoReply,
    scheduleAiNumaraHook,
    startAiHookSweeper,
    cleanAiResponse,
    getTimeContext,
    pickFallbackResponse,
    pickNumaraFollowupFallback,
    generateNumaraFollowup,
    getAiStatus,
    getGeminiApiKeys,
    getOpenRouterApiKeys,
    willAiHandleUserMessage
};
