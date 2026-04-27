use once_cell::sync::Lazy;
use std::collections::HashSet;

// Curated set of common given names (English-language and common transliterated
// forms). Stored lowercase. The list intentionally trades recall for precision —
// we'd rather miss an unusual name than flag every two-capitalized-word phrase
// in prose ("Wall Street", "United States", "New York"). For broader coverage,
// users should turn on LLM augmentation or pass `extra_first_names` (TODO).
//
// Roughly the SSA top-300 plus widely-used non-English names. Keep entries
// lowercase; sorted alphabetically for legibility.
const FIRST_NAMES: &[&str] = &[
    "aaron", "abby", "abdul", "abigail", "adam", "adrian", "agatha", "ahmed",
    "aidan", "aiden", "aisha", "akira", "alan", "alana", "albert", "alberto",
    "alec", "alejandro", "alex", "alexander", "alexandra", "alexis", "alfred",
    "alfredo", "ali", "alice", "alicia", "alison", "allan", "allen", "allison",
    "alvin", "amanda", "amber", "amelia", "amir", "amy", "ana", "anas",
    "andre", "andrea", "andres", "andrew", "andy", "angel", "angela", "angelo",
    "anita", "ann", "anna", "anne", "annie", "anthony", "antoine", "antonio",
    "april", "ariana", "arnold", "arthur", "asher", "ashley", "asia", "audrey",
    "austin", "ava", "barbara", "barry", "beatrice", "becky", "ben", "benjamin",
    "bernard", "beth", "bethany", "betty", "beverly", "bill", "billy", "bob",
    "bobby", "bonnie", "boris", "bradley", "brandon", "brenda", "brett", "brian",
    "bridget", "brittany", "brook", "brooke", "bruce", "bryan", "bryant", "byron",
    "caleb", "calvin", "cameron", "candace", "carl", "carla", "carlos", "carol",
    "caroline", "carolyn", "carter", "casey", "catherine", "cecilia", "celine",
    "chad", "charlene", "charles", "charlie", "charlotte", "chelsea", "chen",
    "cheng", "cheryl", "chloe", "chris", "christian", "christina", "christine",
    "christopher", "cindy", "claire", "clara", "clarence", "claude", "claudia",
    "clay", "clayton", "clifford", "clifton", "clint", "clinton", "clyde", "cody",
    "colby", "cole", "colin", "connie", "connor", "constance", "courtney", "craig",
    "crystal", "curtis", "cynthia", "daisy", "dale", "dallas", "damian", "damien",
    "damon", "dan", "dana", "daniel", "daniela", "danielle", "danny", "daphne",
    "darlene", "darrell", "darren", "darryl", "dave", "david", "dawn", "dean",
    "deborah", "debra", "denise", "dennis", "derek", "derrick", "desiree", "diana",
    "diane", "diego", "dimitri", "dion", "dolores", "dominic", "don", "donald",
    "donna", "doris", "dorothy", "douglas", "drew", "duane", "dustin", "dwayne",
    "dwight", "dylan", "earl", "ebony", "ed", "eddie", "edgar", "edith", "edna",
    "eduardo", "edward", "edwin", "eileen", "elaine", "eleanor", "elena", "eli",
    "eliana", "elias", "elijah", "elise", "elizabeth", "ella", "ellen", "elliot",
    "ellis", "elsa", "emanuel", "emerson", "emil", "emilia", "emily", "emma",
    "enrique", "eric", "erica", "erik", "erika", "erin", "ernest", "esteban",
    "esther", "ethan", "eugene", "eva", "evan", "evangeline", "eve", "evelyn",
    "ezekiel", "fabian", "faith", "fan", "farah", "farhan", "fatima", "felicia",
    "felipe", "felix", "fernando", "fiona", "florence", "frances", "francesca",
    "francis", "francisco", "frank", "frankie", "fred", "freddie", "frederick",
    "gabriel", "gabriella", "gabrielle", "gail", "gao", "garrett", "gary", "gavin",
    "gemma", "genevieve", "geoffrey", "george", "georgia", "gerald", "gerard",
    "gilbert", "gina", "giovanni", "giselle", "glen", "glenn", "gloria", "gordon",
    "grace", "graham", "grant", "greg", "gregory", "guillermo", "gustavo",
    "hailey", "hakim", "han", "hank", "hannah", "harold", "harper", "harriet",
    "harrison", "harry", "harvey", "hassan", "hayden", "heather", "hector", "heidi",
    "helen", "helena", "henrietta", "henry", "herbert", "herman", "hilary", "hiro",
    "holly", "hong", "howard", "hua", "hugh", "hugo", "hunter", "ian", "ibrahim",
    "ida", "ines", "ingrid", "irene", "iris", "isaac", "isabel", "isabella",
    "isabelle", "isaiah", "ivan", "ivy", "jack", "jackie", "jackson", "jacob",
    "jacqueline", "jade", "jaime", "jake", "james", "jamie", "jane", "janet",
    "janice", "jared", "jasmine", "jason", "javier", "jay", "jean", "jeanette",
    "jeanne", "jeff", "jeffery", "jeffrey", "jen", "jenna", "jennifer", "jenny",
    "jeremiah", "jeremy", "jerome", "jerry", "jess", "jesse", "jessica", "jessie",
    "ji", "jia", "jian", "jill", "jim", "jimmy", "jin", "jing", "joan", "joanna",
    "joanne", "jocelyn", "jodi", "joe", "joel", "john", "johnathan", "johnny",
    "jolene", "jon", "jonas", "jonathan", "jordan", "jorge", "jose", "joseph",
    "josephine", "josh", "joshua", "joy", "joyce", "juan", "juana", "judith",
    "judy", "julia", "julian", "juliana", "julie", "juliet", "julio", "june",
    "justin", "justine", "kara", "karen", "karim", "karina", "karl", "karla",
    "kasey", "kate", "katherine", "kathleen", "kathryn", "kathy", "katie",
    "katrina", "kayla", "keisha", "keith", "kelly", "kelsey", "ken", "kenneth",
    "kent", "kevin", "khalid", "kim", "kimberly", "kirk", "kris", "krista",
    "kristen", "kristin", "kristina", "kristopher", "krystal", "kurt", "kyle",
    "kylie", "lance", "lara", "larissa", "larry", "laura", "laurel", "lauren",
    "laurie", "lawrence", "leah", "lee", "leigh", "lena", "leo", "leon", "leonard",
    "leroy", "leslie", "lewis", "li", "liam", "lila", "lillian", "lily", "lin",
    "linda", "lindsay", "lindsey", "lionel", "lisa", "liu", "lloyd", "logan",
    "lois", "lola", "lonnie", "lori", "lorraine", "louis", "louise", "lu",
    "lucas", "lucia", "lucy", "luis", "luke", "luna", "luther", "lydia", "lyle",
    "lynn", "madeline", "madison", "mae", "magdalena", "marc", "marcel", "marcia",
    "marco", "marcus", "margaret", "maria", "marian", "marie", "marilyn", "mario",
    "marisa", "marissa", "mark", "marlene", "marsha", "martha", "martin", "marvin",
    "mary", "mason", "mateo", "mathew", "matt", "matthew", "maureen", "maurice",
    "max", "maxwell", "maya", "megan", "melanie", "melinda", "melissa", "melvin",
    "mercedes", "meredith", "micah", "michael", "micheal", "michelle", "miguel",
    "mike", "min", "ming", "miranda", "miriam", "mitchell", "mohamed", "mohammed",
    "molly", "monica", "monique", "morgan", "morris", "muriel", "mustafa", "myra",
    "myron", "nadia", "nancy", "naomi", "natalia", "natalie", "natasha", "nathan",
    "nathaniel", "neil", "nell", "nelson", "nicholas", "nicole", "nikki", "nina",
    "noah", "noel", "nora", "norma", "norman", "olga", "oliver", "olivia", "omar",
    "oscar", "owen", "paige", "pam", "pamela", "parker", "pat", "patricia",
    "patrick", "patsy", "patti", "patty", "paul", "paula", "pauline", "pearl",
    "pedro", "peggy", "penelope", "penny", "perry", "peter", "philip", "phillip",
    "phoebe", "phyllis", "polly", "preston", "priscilla", "qi", "quentin", "quinn",
    "rachel", "rafael", "ralph", "ramon", "randall", "randy", "raphael", "raul",
    "ray", "raymond", "rebecca", "regina", "reginald", "rene", "rhonda", "ricardo",
    "richard", "rick", "ricky", "riley", "rita", "robert", "roberta", "roberto",
    "robin", "rod", "roderick", "rodney", "roger", "roman", "ron", "ronald",
    "ronnie", "rory", "rosa", "rose", "roshan", "ross", "roxanne", "roy", "ruben",
    "ruby", "rudy", "russell", "ruth", "ryan", "sabrina", "sally", "salman",
    "salvador", "sam", "samantha", "samir", "samuel", "sandra", "sandy", "santiago",
    "sara", "sarah", "scott", "sean", "sebastian", "selena", "serena", "seth",
    "shane", "shannon", "shari", "sharon", "shawn", "sheila", "shelley", "shelly",
    "sherri", "sherry", "sheryl", "shirley", "sidney", "sienna", "sierra", "simon",
    "sofia", "sonia", "sophia", "sophie", "spencer", "stacey", "stacy", "stanley",
    "stella", "stephanie", "stephen", "steve", "steven", "stuart", "sue", "summer",
    "susan", "suzanne", "sylvia", "tabitha", "tamara", "tammy", "tanya", "tara",
    "taylor", "ted", "terence", "teresa", "terrence", "terry", "thelma", "theodore",
    "theresa", "thomas", "tiffany", "tim", "timothy", "tina", "todd", "tom",
    "tommy", "toni", "tony", "tracey", "tracy", "travis", "trevor", "tricia",
    "troy", "tyler", "tyrone", "ursula", "valentina", "valerie", "vanessa",
    "veronica", "vicki", "vickie", "victor", "victoria", "vince", "vincent",
    "virginia", "vivian", "wade", "walter", "wanda", "warren", "wayne", "wei",
    "wendell", "wendy", "wesley", "will", "william", "willie", "willis", "wilma",
    "winston", "xavier", "xin", "yan", "yang", "yi", "yolanda", "yu", "yuki",
    "yves", "zachary", "zane", "zhang", "zoe",
];

static FIRST_NAME_SET: Lazy<HashSet<&'static str>> =
    Lazy::new(|| FIRST_NAMES.iter().copied().collect());

pub fn is_first_name(token: &str) -> bool {
    let trimmed = token.trim_matches(|c: char| !c.is_alphabetic());
    if trimmed.is_empty() {
        return false;
    }
    let lower = trimmed.to_ascii_lowercase();
    FIRST_NAME_SET.contains(lower.as_str())
}

/// Validate a "First Last" / "First Middle Last" candidate by checking only the
/// first whitespace-delimited token against the gazetteer. Surnames are far more
/// diverse than given names, so we don't try to validate them — that would
/// destroy recall.
pub fn person_name_valid(matched: &str) -> bool {
    matched
        .split_whitespace()
        .next()
        .map(is_first_name)
        .unwrap_or(false)
}
